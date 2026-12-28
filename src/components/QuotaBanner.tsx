import { X } from 'lucide-react';

interface QuotaBannerProps {
  onDismiss: () => void;
}

/** Obavezna obavijest kada automatski dodijeljeni Google Maps ključ dosegne dnevnu kvotu */
export function QuotaBanner({ onDismiss }: QuotaBannerProps) {
  return (
    <div
      role="alert"
      className="sticky top-0 z-50 flex items-center justify-center gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-center text-xs text-amber-900 shadow-sm md:text-sm"
    >
      <span>
        Google Maps Platform quota reached. If you are the app owner, visit{' '}
        <a
          href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-amber-950 underline hover:text-amber-800"
        >
          maps developer site
        </a>{' '}
        for instructions to update your account.
      </span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Zatvori obavijest o kvoti"
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-amber-900 transition-colors hover:bg-amber-200/70 focus-visible:outline-2 focus-visible:outline-amber-700"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
