import { useEffect, type ReactNode, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './icons';
import { useI18n } from './i18n';

/** A centred card over a dimmed page. Escape or a click outside closes it. */
export function Dialog({ children, onClose, label, wide, huge, plain }: { children: ReactNode; onClose: () => void; label: string; /** A bigger card (a photo preview), from sm up. */ wide?: boolean; /** Nearly the whole screen (Stripe's payment form, which lays itself out in two columns when it has the room). */ huge?: boolean;
  /** WhatsApp Web's small confirm box (measured: 280px, radius 28px, padding 24/16/16, menu surface, a light veil). */ plain?: boolean }) {
  // Where a downward drag started, so a sheet can be pushed away with a thumb.
  const drag = useRef<{ y: number; el: HTMLDivElement } | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  // Rendered at the end of <body>, not where it is used: a dialog opened from inside a message bubble (view once, poll voters,
  // a contact card) would otherwise be trapped by the bubble's entrance animation, whose transform makes `fixed` mean "fixed
  // to the bubble", and the sheet showed squeezed inside the chat. Clicks are stopped here so they do not reach the bubble.
  return createPortal(
    // The backdrop fades, the card scales in with the emphasis curve: it should feel like
    // the card arrives, not like it was always there. Both stop under "reduced animations".
    // On a phone it is a bottom sheet (thumb-reachable, slides up, with a grab handle);
    // from sm up it stays the centred card.
    <div className={`fixed inset-0 z-50 ${plain ? 'bg-black/30' : 'bg-black/50 backdrop-blur-[2px]'} flex items-end sm:items-center justify-center sm:p-4 animate-fade-in`} onClick={e => { e.stopPropagation(); onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={label}
        className={plain ? 'wa-dlg w-full sm:w-[280px] animate-menu-in' : `sheet card elevated-3 w-full ${huge ? 'sm:max-w-6xl' : wide ? 'sm:max-w-xl' : 'sm:max-w-sm'} max-h-[88dvh] overflow-y-auto
          !rounded-b-none sm:!rounded-2xl !rounded-t-3xl px-5 pt-3 sm:pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]`}
        onClick={e => e.stopPropagation()}
        onTouchStart={e => { drag.current = { y: e.touches[0].clientY, el: e.currentTarget }; }}
        onTouchMove={e => {
          const d = drag.current;
          if (!d || window.matchMedia('(min-width: 640px)').matches) return;
          const dy = Math.max(0, e.touches[0].clientY - d.y);
          d.el.style.transform = `translateY(${dy}px)`;
          d.el.style.transition = 'none';
        }}
        onTouchEnd={e => {
          const d = drag.current; drag.current = null;
          if (!d) return;
          const dy = e.changedTouches[0].clientY - d.y;
          d.el.style.transition = '';
          d.el.style.transform = '';
          if (dy > 110) onClose();
        }}>
        {!plain && <span aria-hidden className="sm:hidden block mx-auto mb-3 w-10 h-1.5 rounded-full bg-line" />}
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** WhatsApp's header for a small box: a close X at the start, then the title. The same on every such box. */
export function SheetHead({ title, onClose }: { title: string; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-4 -mt-1">
      <button type="button" onClick={onClose} aria-label={t.close} title={t.close}
        className="w-9 h-9 -ms-2 shrink-0 rounded-full text-muted hover:text-ink hover:bg-[var(--color-selected)] flex items-center justify-center transition-colors duration-[var(--dur-instant)]">
        <Icon name="x" className="w-5 h-5" />
      </button>
      <h2 className="text-title font-medium text-ink">{title}</h2>
    </div>
  );
}
