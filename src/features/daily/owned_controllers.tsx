// MISSING: lib/features/daily/owned_controllers.dart
// بديل صوري أدنى لتوقيع OwnedControllers دون اختراع منطق إضافي.

import { useEffect, useRef, type ReactNode } from 'react';
import { ImdTextController } from '../../core/ui/imd_form';

export interface OwnedControllersProps {
  readonly initial: readonly string[];
  readonly builder: (controllers: readonly ImdTextController[]) => ReactNode;
}

// MISSING: lib/features/daily/owned_controllers.dart
export function OwnedControllers({ initial, builder }: OwnedControllersProps) {
  const ref = useRef<ImdTextController[] | null>(null);
  if (ref.current === null) {
    ref.current = initial.map((v) => new ImdTextController(v));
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
