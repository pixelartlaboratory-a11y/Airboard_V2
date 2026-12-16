interface Props {
  loading: boolean;
  status: string;
  error: string | null;
  onStart: () => void;
  onSkip: () => void;
  onGuide: () => void;
}

/** The main menu: a name, two ways in, and the guide. */
export default function StartScreen({ loading, status, error, onStart, onSkip, onGuide }: Props) {
  return (
    <div data-ui className="fixed inset-0 z-[60] flex items-center justify-center bg-white/80 p-6 backdrop-blur-md">
      <div
        className="rise flex w-full max-w-[360px] flex-col items-center p-9 text-center"
        style={{
          borderRadius: 30,
          background: "#d8d5cc",
          boxShadow: "0 2px 4px rgba(71,68,64,0.18), 0 40px 80px -30px rgba(71,68,64,0.55)",
        }}
      >
        <div className="relative mb-4 h-10 w-10">
          <span className="absolute left-0 top-1 h-8 w-5 rounded-[7px] bg-sand" />
          <span className="absolute left-3.5 top-0 h-8 w-5 rounded-[7px] bg-umber" />
        </div>
        <div className="text-[26px] font-semibold tracking-tight text-ink">Airboard</div>
        <div className="mt-1 text-[13px] text-umber">Think with your hands.</div>

        {error && (
          <div className="mt-5 w-full rounded-2xl bg-umber px-4 py-3 text-left text-[12.5px] leading-[1.45] text-card">{error}</div>
        )}

        <button
          onClick={onStart}
          disabled={loading}
          className="mt-7 flex h-12 w-full items-center justify-center gap-2.5 rounded-full bg-umber px-6 text-[14px] font-semibold text-card transition hover:bg-ink disabled:opacity-80"
        >
          {loading ? (
            <>
              <span className="spinner" />
              {status || "Starting…"}
            </>
          ) : (
            "Start with camera"
          )}
        </button>
        <div className="mt-3 flex w-full gap-3">
          <button
            onClick={onSkip}
            disabled={loading}
            className="h-11 flex-1 rounded-full border border-sand text-[13px] font-medium text-umber transition hover:bg-white/50 disabled:opacity-50"
          >
            Mouse only
          </button>
          <button
            onClick={onGuide}
            className="h-11 flex-1 rounded-full border border-sand text-[13px] font-medium text-umber transition hover:bg-white/50"
          >
            Guide
          </button>
        </div>
      </div>
    </div>
  );
}
