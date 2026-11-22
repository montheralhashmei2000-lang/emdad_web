/// محرك القواعد — نقل مطابق لـ rules-engine.js بصياغة بشرية ودون أي تنفيذ ديناميكي (eval).
/// الصياغة: `IF stock('أرز') < 100 AND daysLeft('') <= 3 THEN notify('الرصيد منخفض'); block('')`

export class RuleCondition {
  /// اسم مصدر البيانات: stock, daysLeft, avgUse, transfers, qty …
  readonly source: string;
  readonly arg: string;
  readonly op: string; // > < >= <= == !=
  readonly value: number;

  constructor({
    source,
    arg,
    op,
    value,
  }: {
    readonly source: string;
    readonly arg: string;
    readonly op: string;
    readonly value: number;
  }) {
    this.source = source;
    this.arg = arg;
    this.op = op;
    this.value = value;
  }
}

export class RuleAction {
  /// notify | block | warn (تنبيه بمبرر) | lock (قفل بتوقيع الآمر) | أي إجراء يضيفه التطبيق لاحقًا
  readonly action: string;
  readonly arg: string;

  constructor({ action, arg }: { readonly action: string; readonly arg: string }) {
    this.action = action;
    this.arg = arg;
  }
}

export class Rule {
  readonly id: string;
  readonly line: string;
  readonly conditions: readonly RuleCondition[];
  readonly actions: readonly RuleAction[];
  readonly enabled: boolean;

  constructor({
    id,
    line,
    conditions,
    actions,
    enabled = true,
  }: {
    readonly id: string;
    readonly line: string;
    readonly conditions: readonly RuleCondition[];
    readonly actions: readonly RuleAction[];
    readonly enabled?: boolean;
  }) {
    this.id = id;
    this.line = line;
    this.conditions = conditions;
    this.actions = actions;
    this.enabled = enabled;
  }
}

/// قرار الصرف بثلاث درجات بدل «مسموح / مرفوض».
///
/// • [pass] — يمرّ السند مباشرة.
/// • [softWarningRequiresReason] — يُحفظ بشرط مبرّرٍ مكتوب يُدقَّق.
/// • [hardLockRequiresOwnerSign] — لا يمرّ إلا بتوقيع الآمر الإلكتروني ومبرّر.
///
/// والمنع المطلق (`block` في قواعد الجهة) ليس درجةً هنا: لا يتجاوزه توقيع.
export enum RuleDecision {
  pass = 0,
  softWarningRequiresReason = 1,
  hardLockRequiresOwnerSign = 2,
}

export function ruleDecisionLabel(decision: RuleDecision): string {
  switch (decision) {
    case RuleDecision.pass:
      return 'يمر مباشرة';
    case RuleDecision.softWarningRequiresReason:
      return 'تنبيه — يلزمه مبرر';
    case RuleDecision.hardLockRequiresOwnerSign:
      return 'قفل — يلزمه توقيع الآمر';
  }
}

/// الأشدّ من قرارين.
export function ruleDecisionMax(a: RuleDecision, b: RuleDecision): RuleDecision {
  return b > a ? b : a;
}

export function ruleDecisionWorst(all: Iterable<RuleDecision>): RuleDecision {
  let worst = RuleDecision.pass;
  for (const d of all) {
    worst = ruleDecisionMax(worst, d);
  }
  return worst;
}

export class RulesRunResult {
  readonly fired: readonly RuleAction[];
  readonly notifications: readonly string[];

  /// `block` — منعٌ مطلق.
  readonly blocked: boolean;

  /// رسائل `warn(...)` — تنبيه يلزمه مبرر.
  readonly warnings: readonly string[];

  /// رسائل `lock(...)` — قفلٌ يلزمه توقيع الآمر.
  readonly locks: readonly string[];

  constructor({
    fired,
    notifications,
    blocked,
    warnings = [],
    locks = [],
  }: {
    readonly fired: readonly RuleAction[];
    readonly notifications: readonly string[];
    readonly blocked: boolean;
    readonly warnings?: readonly string[];
    readonly locks?: readonly string[];
  }) {
    this.fired = fired;
    this.notifications = notifications;
    this.blocked = blocked;
    this.warnings = warnings;
    this.locks = locks;
  }

  /// درجة القرار بلا المنع المطلق (يُقرأ من [blocked]).
  get decision(): RuleDecision {
    if (this.locks.length > 0) return RuleDecision.hardLockRequiresOwnerSign;
    if (this.warnings.length > 0) return RuleDecision.softWarningRequiresReason;
    return RuleDecision.pass;
  }
}

export type RuleDataSource = (arg: string, context: Record<string, unknown>) => number;

export class RulesEngine {
  private readonly _sources = new Map<string, RuleDataSource>();

  constructor() {
    // مصادر البيانات الافتراضية — نفس أسماء النسخة الحالية
    this.registerSource('stock', (arg, ctx) =>
      RulesEngine._num(RulesEngine._readMap(ctx['stockMap'], arg)),
    );
    this.registerSource('daysLeft', (_arg, ctx) => RulesEngine._num(ctx['daysLeft']));
    this.registerSource('avgUse', (arg, ctx) =>
      RulesEngine._num(RulesEngine._readMap(ctx['avgUse'], arg)),
    );
    this.registerSource('transfers', (arg, ctx) =>
      RulesEngine._num(RulesEngine._readMap(ctx['transfers'], arg)),
    );
    this.registerSource('qty', (_arg, ctx) => RulesEngine._num(ctx['qty']));
  }

  registerSource(name: string, fn: RuleDataSource): void {
    this._sources.set(name, fn);
  }

  private static readonly _ruleRe = /^IF\s+(.+)\s+THEN\s+(.+)$/i;
  private static readonly _condRe =
    /^([A-Za-z_][\w.]*)\(([^)]*)\)\s*(<=|>=|==|!=|<|>)\s*([-\d.]+)$/;
  private static readonly _actRe = /^([A-Za-z_]+)\(([^)]*)\)$/;

  parse(text: string): Rule[] {
    const rules: Rule[] = [];
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line.length === 0 || line.startsWith('#')) continue;
      const m = RulesEngine._ruleRe.exec(line);
      if (m == null) continue;

      const conds: RuleCondition[] = [];
      for (const raw of m[1].split(/\s+AND\s+/i)) {
        const c = RulesEngine._condRe.exec(raw.trim());
        if (c == null) continue;
        const parsedVal = Number.parseFloat(c[4]);
        conds.push(
          new RuleCondition({
            source: c[1],
            arg: RulesEngine._unquote(c[2]),
            op: c[3],
            value: Number.isFinite(parsedVal) ? parsedVal : 0,
          }),
        );
      }

      const acts: RuleAction[] = [];
      for (const raw of m[2].split(/\s*;\s*/)) {
        const a = RulesEngine._actRe.exec(raw.trim());
        if (a == null) continue;
        acts.push(
          new RuleAction({
            action: a[1],
            arg: RulesEngine._unquote(a[2]),
          }),
        );
      }

      if (conds.length > 0 && acts.length > 0) {
        rules.push(
          new Rule({
            id: `rule-${i + 1}`,
            line,
            conditions: conds,
            actions: acts,
          }),
        );
      }
    }
    return rules;
  }

  evaluate(rule: Rule, context: Record<string, unknown>): boolean {
    for (const c of rule.conditions) {
      const src = this._sources.get(c.source);
      const value =
        src != null
          ? RulesEngine._num(src(c.arg, context))
          : RulesEngine._resolvePath(context, `${c.source}.${c.arg}`);
      if (!RulesEngine._compare(c.op, value, c.value)) return false;
    }
    return true;
  }

  run(text: string, context: Record<string, unknown>): RulesRunResult {
    return this.runRules(this.parse(text), context);
  }

  runRules(rules: readonly Rule[], context: Record<string, unknown>): RulesRunResult {
    const fired: RuleAction[] = [];
    const notes: string[] = [];
    const warnings: string[] = [];
    const locks: string[] = [];
    let blocked = false;
    for (const r of rules) {
      if (!r.enabled) continue;
      if (!this.evaluate(r, context)) continue;
      for (const a of r.actions) {
        fired.push(a);
        if (a.action === 'notify') notes.push(a.arg);
        if (a.action === 'block') blocked = true;
        // نصّ الإجراء رسالته؛ وإجراءٌ بلا نص يأخذ سطر القاعدة ليُعرف سببه.
        if (a.action === 'warn') warnings.push(a.arg.length === 0 ? r.line : a.arg);
        if (a.action === 'lock') locks.push(a.arg.length === 0 ? r.line : a.arg);
      }
    }
    return new RulesRunResult({
      fired,
      notifications: notes,
      blocked,
      warnings,
      locks,
    });
  }

  private static _compare(op: string, a: number, b: number): boolean {
    switch (op) {
      case '>':
        return a > b;
      case '<':
        return a < b;
      case '>=':
        return a >= b;
      case '<=':
        return a <= b;
      case '==':
        return a === b;
      case '!=':
        return a !== b;
      default:
        return false;
    }
  }

  private static _readMap(container: unknown, key: string): unknown {
    if (container instanceof Map) return container.get(key);
    if (container !== null && typeof container === 'object') {
      return (container as Record<string, unknown>)[key];
    }
    return undefined;
  }

  private static _num(v: unknown): number {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string') {
      const trimmed = v.trim();
      if (trimmed.length === 0) return 0;
      const n = Number(trimmed);
      return Number.isFinite(n) ? n : 0;
    }
    return 0;
  }

  private static _resolvePath(src: Record<string, unknown>, path: string): number {
    let cur: unknown = src;
    for (const part of path.split('.')) {
      if (cur instanceof Map) {
        cur = cur.get(part);
      } else if (cur !== null && typeof cur === 'object') {
        cur = (cur as Record<string, unknown>)[part];
      } else {
        return 0;
      }
    }
    return RulesEngine._num(cur);
  }

  private static _unquote(v: string): string {
    return v.trim().replace(/^['"]|['"]$/g, '');
  }
}
