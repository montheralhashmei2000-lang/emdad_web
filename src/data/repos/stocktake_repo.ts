import { Ids } from '../../core/ids';
import { ApprovalBlocked, MakerChecker } from '../../domain/maker_checker';
import {
  AdjustmentsCompanion,
  AppDatabase,
  StocktakeLinesCompanion,
  StocktakesCompanion,
  type Item,
  type Stocktake,
  type StocktakeLine,
} from '../db/app_database';
import { sqlAnd, Value } from '../db/sqlite_driver';
import { AuditRepo } from './audit_repo';
import { CatalogRepo, type ItemUnit } from './catalog_repo';
import { DocNumbering } from './doc_numbering';
import { MovementsRepo } from './movements_repo';

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/// دورة الجرد الكاملة: إنشاء الأمر ← العد الفعلي ← تحليل الفروقات ←
/// التسوية والاعتماد ← السجل. قواعدها:
/// • رصيد الدفاتر يُلتقط من دفتر أرصدة المستودع لحظة إنشاء الأمر.
/// • تجميد المستودع يمنع أي حركة عليه ما دام الأمر مفتوحًا.
/// • الاعتماد يكتب فرق كل صنف تسويةً في رصيد المستودع، ثم يُغلق الأمر.
export class StocktakeRepo {
  readonly db: AppDatabase;

  constructor(db: AppDatabase) {
    this.db = db;
  }

  static readonly counting = 'COUNTING';
  static readonly review = 'REVIEW';
  static readonly closed = 'CLOSED';
  static readonly cancelled = 'CANCELLED';

  static readonly decisionAdjust = 'ADJUST';
  static readonly decisionIgnore = 'IGNORE';
  static readonly decisionRecount = 'RECOUNT';

  allSessions(): Promise<Stocktake[]> {
    return this.db.select(this.db.stocktakes).get();
  }

  async sessions({
    warehouse,
    status,
  }: {
    readonly warehouse?: string | null;
    readonly status?: string | null;
  } = {}): Promise<Stocktake[]> {
    const q = this.db.select(this.db.stocktakes);
    if (warehouse != null && warehouse.length > 0) {
      q.where((t) => t.warehouse.equals(warehouse));
    }
    if (status != null && status.length > 0) {
      q.where((t) => t.status.equals(status));
    }
    const rows = await q.get();
    rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return rows;
  }

  async sessionById(id: string): Promise<Stocktake | null> {
    const rows = await this.db
      .select(this.db.stocktakes)
      .where((t) => t.id.equals(id))
      .get();
    return rows.length === 0 ? null : rows[0];
  }

  /// أمر جرد مفتوح يجمّد المستودع (إن وُجد) — تستخدمه شاشات الحركات للمنع.
  async frozenOrderOf(warehouse: string): Promise<Stocktake | null> {
    const rows = await this.db
      .select(this.db.stocktakes)
      .where((t) =>
        sqlAnd(
          t.warehouse.equals(warehouse),
          t.freeze.equals(true),
          t.status.isNotValue(StocktakeRepo.closed),
        ),
      )
      .get();
    return rows.length === 0 ? null : rows[0];
  }

  async lines(sessionId: string): Promise<StocktakeLine[]> {
    const rows = await this.db
      .select(this.db.stocktakeLines)
      .where((t) => t.sessionId.equals(sessionId))
      .get();
    rows.sort((a, b) => compareCodeUnits(a.itemName, b.itemName));
    return rows;
  }

  /// إنشاء أمر جرد والتقاط رصيد الدفاتر لكل صنف في المستودع المحدد.
  async createOrder({
    warehouse,
    date,
    type = 'FULL',
    categoryId = '',
    categoryName = '',
    committee = '',
    freeze = true,
    notes = '',
    createdBy = '',
  }: {
    readonly warehouse: string;
    readonly date: string;
    readonly type?: string;
    readonly categoryId?: string;
    readonly categoryName?: string;
    readonly committee?: string;
    readonly freeze?: boolean;
    readonly notes?: string;
    readonly createdBy?: string;
  }): Promise<string> {
    const catalog = new CatalogRepo(this.db);
    const moves = new MovementsRepo(this.db);
    const balances = await moves.balances({ warehouse });
    const items = await catalog.items();
    // `PARTIAL` = جرد جزئي بتصنيف محدد، وما عداه يشمل كل الأصناف.
    const scoped =
      type === 'PARTIAL' && categoryId.length > 0
        ? items.filter((i) => i.categoryId === categoryId)
        : items;

    const id = Ids.next('stk');
    const orderNo = await this._nextOrderNo();

    // الأمر وسطوره معًا: انقطاعٌ بينهما كان يترك أمرًا «قيد العد» بلا سطور يجمّد
    // المستودع ولا يُعدّ فيه شيء.
    await this.db.transaction(async () => {
      await this.db.into(this.db.stocktakes).insert(
        StocktakesCompanion.insert({
          id,
          orderNo: Value.of(orderNo),
          type: Value.of(type),
          date: Value.of(date),
          warehouse: Value.of(warehouse),
          categoryId: Value.of(categoryId),
          categoryName: Value.of(categoryName),
          committee: Value.of(committee),
          freeze: Value.of(freeze),
          status: Value.of(StocktakeRepo.counting),
          itemsCount: Value.of(scoped.length),
          notes: Value.of(notes),
          createdBy: Value.of(createdBy),
        }),
      );

      await this.db.batch((b) => {
        for (const item of scoped) {
          b.insert(
            this.db.stocktakeLines,
            StocktakeLinesCompanion.insert({
              id: Ids.next(`stl-${item.id}`),
              sessionId: id,
              itemId: item.id,
              itemCode: Value.of(item.code),
              itemName: Value.of(item.name),
              unitName: Value.of(item.baseUnit),
              systemQty: Value.of(balances[item.id] ?? 0),
            }),
          );
        }
      });
    });
    return id;
  }

  /// `nextNo()` — STK-<السنة>-<رمز الجهاز>-<تسلسل من ثلاث خانات> لأوامر السنة الحالية.
  ///
  /// رمز الجهاز (انظر [DocNumbering]) يمنع أن يحمل أمرا جرد من فرعين الرقم نفسه
  /// بعد المزامنة. التسلسل يُكمل من أوامر هذا الجهاز ومن الصيغة القديمة بلا رمز.
  private async _nextOrderNo(): Promise<string> {
    const year = new Date().getFullYear();
    const code = await new DocNumbering(this.db).deviceCode();
    const re = new RegExp(`^STK-${year}-(?:${code}-)?(\\d+)$`);
    let max = 0;
    for (const o of await this.db.select(this.db.stocktakes).get()) {
      const m = re.exec(o.orderNo);
      const n = m === null ? 0 : Number.parseInt(m[1], 10);
      if (n > max) max = n;
    }
    return `STK-${year}-${code}-${String(max + 1).padStart(3, '0')}`;
  }

  /// أمر جرد مفتوح على المستودع (مجمّدًا كان أو لا) — يمنع فتح أمر ثانٍ له.
  async openOrderOf(warehouse: string): Promise<Stocktake | null> {
    const rows = await this.db
      .select(this.db.stocktakes)
      .where((t) =>
        sqlAnd(
          t.warehouse.equals(warehouse),
          t.status.equals(StocktakeRepo.counting),
        ),
      )
      .get();
    return rows.length === 0 ? null : rows[0];
  }

  /// تسجيل العد الفعلي لصنف: كميات بالوحدات المختلفة تُحوَّل إلى وحدة الأساس.
  async saveCount({
    lineId,
    countsByUnit,
    factors,
  }: {
    readonly lineId: string;
    readonly countsByUnit: Readonly<Record<string, number>>;
    readonly factors: Readonly<Record<string, number>>;
  }): Promise<void> {
    let base = 0.0;
    for (const [unit, qty] of Object.entries(countsByUnit)) {
      base += qty * (factors[unit] ?? 1);
    }
    base = StocktakeRepo._round(base);

    const rows = await this.db
      .select(this.db.stocktakeLines)
      .where((t) => t.id.equals(lineId))
      .get();
    if (rows.length === 0) return;
    const line = rows[0];

    await this.db
      .update(this.db.stocktakeLines)
      .where((t) => t.id.equals(lineId))
      .write(
        StocktakeLinesCompanion({
          counts: Value.of(JSON.stringify(countsByUnit)),
          countedQty: Value.of(base),
          variance: Value.of(StocktakeRepo._round(base - line.systemQty)),
          status: Value.of('COUNTED'),
        }),
      );
  }

  /// `addItem()` — صنف مكتشف أثناء العد يُضاف للأمر برصيد دفتري لحظي.
  async addDiscoveredItem({
    sessionId,
    item,
    warehouse,
  }: {
    readonly sessionId: string;
    readonly item: Item;
    readonly warehouse: string;
  }): Promise<void> {
    const balances = await new MovementsRepo(this.db).balances({ warehouse });
    await this.db.into(this.db.stocktakeLines).insert(
      StocktakeLinesCompanion.insert({
        id: Ids.next('stl'),
        sessionId,
        itemId: item.id,
        itemCode: Value.of(item.code),
        itemName: Value.of(item.name),
        unitName: Value.of(item.baseUnit),
        systemQty: Value.of(StocktakeRepo._round(balances[item.id] ?? 0)),
        discovered: Value.of(true),
      }),
    );
    const session = await this.sessionById(sessionId);
    if (session !== null) {
      await this.db
        .update(this.db.stocktakes)
        .where((t) => t.id.equals(sessionId))
        .write(StocktakesCompanion({ itemsCount: Value.of(session.itemsCount + 1) }));
    }
  }

  /// `cancelOrder()` — إلغاء الأمر ورفع التجميد مع حفظ السبب.
  async cancelOrder({
    sessionId,
    reason,
    cancelledBy = '',
  }: {
    readonly sessionId: string;
    readonly reason: string;
    readonly cancelledBy?: string;
  }): Promise<void> {
    const session = await this.sessionById(sessionId);
    if (session === null) return;
    await this.db
      .update(this.db.stocktakes)
      .where((t) => t.id.equals(sessionId))
      .write(
        StocktakesCompanion({
          status: Value.of(StocktakeRepo.cancelled),
          freeze: Value.of(false),
          cancelReason: Value.of(reason),
          cancelledBy: Value.of(cancelledBy),
          closedDate: Value.of(StocktakeRepo._today()),
        }),
      );
    await new AuditRepo(this.db).write(
      'STOCKTAKE_CANCELLED',
      'stocktake',
      `إلغاء أمر الجرد ${session.orderNo}`,
      {
        details: {
          refNo: session.orderNo,
          warehouse: session.warehouse,
          status: StocktakeRepo.cancelled,
          reason,
          risk: 'sensitive',
        },
      },
    );
  }

  async setDecision({
    lineId,
    decision,
    reason = '',
  }: {
    readonly lineId: string;
    readonly decision: string;
    readonly reason?: string;
  }): Promise<void> {
    await this.db
      .update(this.db.stocktakeLines)
      .where((t) => t.id.equals(lineId))
      .write(
        StocktakeLinesCompanion({
          decision: Value.of(decision),
          reason: Value.of(reason),
        }),
      );
  }

  async moveToReview(sessionId: string): Promise<void> {
    await this.db
      .update(this.db.stocktakes)
      .where((t) => t.id.equals(sessionId))
      .write(StocktakesCompanion({ status: Value.of(StocktakeRepo.review) }));
  }

  /// اعتماد التسوية: تُكتب فروق الأصناف المقرَّر تسويتها كحركات تسوية على
  /// المستودع، ثم يُغلق الأمر ويُفك التجميد. الأصناف المهملة أو المطلوب
  /// إعادة عدّها لا تُغيِّر الرصيد.
  ///
  /// **في معاملة واحدة** (M-3): كان كل سطر يُكتب وحده ثم يُغلق الأمر، فانقطاعٌ في
  /// المنتصف يترك تسوياتٍ جزئية والمستودع مجمَّدًا، وإعادة الاعتماد تفشل لأن
  /// معرّف التسوية حتميٌّ والإدراج عادي. الآن: الكل أو لا شيء، والإدراج يحتمل
  /// التكرار، والأمر المغلق لا يُعتمد ثانيةً.
  async approve({
    sessionId,
    approvedBy = '',
    exempt = false,
  }: {
    readonly sessionId: string;
    readonly approvedBy?: string;
    readonly exempt?: boolean;
  }): Promise<number> {
    // فصل المهام: من فتح أمر الجرد لا يعتمد تسويته ([exempt] = مدير أو مالك).
    const opened = await this.sessionById(sessionId);
    if (opened !== null) {
      const self = MakerChecker.violation({
        createdBy: opened.createdBy,
        actor: approvedBy,
        exempt,
        doc: `أمر الجرد ${opened.orderNo}`,
      });
      if (self !== null) throw new ApprovalBlocked(self);
    }

    let applied = 0;
    let totalAdjusted = 0.0;
    let bookDrift = 0;
    let session: Stocktake | null = null;

    await this.db.transaction(async () => {
      session = await this.sessionById(sessionId);
      if (
        session === null ||
        session.status === StocktakeRepo.closed ||
        session.status === StocktakeRepo.cancelled
      ) {
        return;
      }

      // الفرق يُحسب على رصيد الدفاتر **الآن** لا على لقطة فتح الأمر: حركاتٌ من
      // أجهزةٍ أخرى تصل بالمزامنة أثناء الجرد (وقعت قبل العدّ فعلًا)، أو جردٌ بلا
      // تجميد، كانت تُنتج تسويةً خاطئة بقدرها. والسطر يُحدَّث بالرصيد والفرق
      // المعتمَدين ليطابق التقريرُ التسويةَ.
      const book = await new MovementsRepo(this.db).balances({
        warehouse: session.warehouse,
      });
      const rows: StocktakeLine[] = [];
      for (const l of await this.lines(sessionId)) {
        const counted = l.countedQty;
        if (counted === null) {
          rows.push(l);
          continue;
        }
        const now = book[l.itemId] ?? 0;
        if (Math.abs(now - l.systemQty) < 1e-9) {
          rows.push(l);
          continue;
        }
        bookDrift++;
        const variance = StocktakeRepo._round(counted - now);
        await this.db
          .update(this.db.stocktakeLines)
          .where((t) => t.id.equals(l.id))
          .write(
            StocktakeLinesCompanion({
              systemQty: Value.of(now),
              variance: Value.of(variance),
            }),
          );
        rows.push({ ...l, systemQty: now, variance });
      }

      for (const l of rows) {
        const variance = l.variance ?? 0;
        if (
          l.decision !== StocktakeRepo.decisionAdjust ||
          variance === 0 ||
          l.countedQty === null
        ) {
          continue;
        }
        await this.db.into(this.db.adjustments).insertOnConflictUpdate(
          AdjustmentsCompanion.insert({
            id: `adj-${l.id}`,
            refNo: Value.of(session.orderNo),
            date: Value.of(session.date),
            warehouse: Value.of(session.warehouse),
            itemId: Value.of(l.itemId),
            itemCode: Value.of(l.itemCode),
            itemName: Value.of(l.itemName),
            unitName: Value.of(l.unitName),
            qty: Value.of(variance),
            baseQty: Value.of(variance),
            createdBy: Value.of(approvedBy),
            sessionId: Value.of(sessionId),
            reason: Value.of(l.reason),
            approvedBy: Value.of(approvedBy),
          }),
        );
        await this.db
          .update(this.db.stocktakeLines)
          .where((t) => t.id.equals(l.id))
          .write(StocktakeLinesCompanion({ status: Value.of('SETTLED') }));
        totalAdjusted += Math.abs(variance);
        applied++;
      }

      const counted = rows.filter((l) => l.countedQty !== null);
      const varied = counted.filter((l) => (l.variance ?? 0) !== 0).length;
      await this.db
        .update(this.db.stocktakes)
        .where((t) => t.id.equals(sessionId))
        .write(
          StocktakesCompanion({
            status: Value.of(StocktakeRepo.closed),
            freeze: Value.of(false),
            closedDate: Value.of(StocktakeRepo._today()),
            closedBy: Value.of(approvedBy),
            countedCount: Value.of(counted.length),
            varianceCount: Value.of(varied),
            adjustedCount: Value.of(applied),
          }),
        );
    });

    const done = session as Stocktake | null;
    if (
      done === null ||
      done.status === StocktakeRepo.closed ||
      done.status === StocktakeRepo.cancelled
    ) {
      return 0;
    }

    await new AuditRepo(this.db).write(
      'STOCKTAKE_POSTED',
      'stocktake',
      `اعتماد تسوية الجرد ${done.orderNo}`,
      {
        details: {
          refNo: done.orderNo,
          warehouse: done.warehouse,
          status: StocktakeRepo.closed,
          itemCount: applied,
          totalBaseQty: totalAdjusted,
          // أصنافٌ تغيّر رصيدها الدفتري منذ فتح الأمر فأُعيد حساب فرقها.
          bookDrift,
          risk: 'critical',
        },
      },
    );
    return applied;
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.db
      .delete(this.db.stocktakeLines)
      .where((t) => t.sessionId.equals(sessionId))
      .go();
    await this.db
      .delete(this.db.stocktakes)
      .where((t) => t.id.equals(sessionId))
      .go();
  }

  static countsOf(line: StocktakeLine): Record<string, number> {
    const raw: unknown = JSON.parse(line.counts);
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      return {};
    }
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      out[k] = Number(v);
    }
    return out;
  }

  /// توزيع كمية بوحدة الأساس على الوحدات من الأكبر إلى الأصغر (للعرض).
  static split(
    baseQty: number,
    unitsDescending: readonly ItemUnit[],
  ): Record<string, number> {
    const out: Record<string, number> = {};
    let rest = Math.abs(baseQty);
    for (let i = 0; i < unitsDescending.length; i++) {
      const u = unitsDescending[i];
      const f = u.factor <= 0 ? 1.0 : u.factor;
      if (i === unitsDescending.length - 1) {
        out[u.name] = StocktakeRepo._round(rest / f);
      } else {
        const whole = Math.floor(rest / f);
        if (whole > 0) out[u.name] = whole;
        rest = StocktakeRepo._round(rest - whole * f);
      }
    }
    if (baseQty < 0) {
      for (const k of Object.keys(out)) {
        out[k] = out[k] === 0 ? 0 : -out[k];
      }
    }
    return out;
  }

  private static _today(): string {
    const n = new Date();
    const y = String(n.getFullYear()).padStart(4, '0');
    const mo = String(n.getMonth() + 1).padStart(2, '0');
    const d = String(n.getDate()).padStart(2, '0');
    return `${y}-${mo}-${d}`;
  }

  private static _round(v: number): number {
    const r = dartRound(v * 1000) / 1000;
    return r === 0 ? 0 : r;
  }
}
