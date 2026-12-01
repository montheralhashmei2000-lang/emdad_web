import { useEffect, useRef, type ReactNode } from 'react';
import { ImdTextController } from '../../core/ui/imd_form';

/// متحكّمات حقول نافذةٍ تملكها النافذة نفسها: تُنشأ معها وتُتلف بزوالها.
///
/// إتلافها بعد `await showImdModal(...)` خطأ: الوعد يُحلّ عند بدء الإغلاق، وحركة
/// الخروج ما زالت تبني الحقل فيُستعمل متحكّمٌ مُتلَف («used after being disposed»).
/// فالقيمة تُلتقط قبل الإغلاق (في زرّ التأكيد أو `onChanged`)، والإتلاف لهذه.
export interface OwnedControllersProps {
  /// النص الابتدائي لكل متحكّم، بترتيبه في [builder].
  readonly initial: readonly string[];
  readonly builder: (controllers: readonly ImdTextController[]) => ReactNode;
}

export function OwnedControllers({ initial, builder }: OwnedControllersProps) {
  const ref = useRef<ImdTextController[] | null>(null);
  if (ref.current === null) {
    ref.current = initial.map((t) => new ImdTextController(t));
  }

  useEffect(() => {
    const controllers = ref.current;
    return () => {
      if (controllers !== null) {
        for (const c of controllers) {
          c.dispose();
        }
      }
      ref.current = null;
    };
  }, []);

  return <>{builder(ref.current)}</>;
}
