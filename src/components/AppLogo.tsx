import { APP_NAME } from "@/lib/brand";

export function AppLogo({ size = 200 }: { size?: number }) {
  const icon = Math.max(28, Math.round(size * 0.28));
  const title = Math.max(16, Math.round(size * 0.14));

  return (
    <div
      className="inline-flex flex-col items-center gap-2 select-none"
      style={{ width: size }}
      aria-label={APP_NAME}
    >
      <div
        className="overflow-hidden rounded-full border border-primary/40 bg-primary/10"
        style={{ width: icon * 1.6, height: icon * 1.6 }}
      >
        <img
          src="/mascaras-teatrales.png"
          alt=""
          className="size-full object-contain object-center"
        />
      </div>
      <span
        className="font-display tracking-[0.08em] text-brand uppercase text-center leading-none"
        style={{ fontSize: title }}
      >
        {APP_NAME}
      </span>
    </div>
  );
}
