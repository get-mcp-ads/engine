import { Fragment } from "react";

export function Figures({ value }: { value: string }) {
  return (
    <>
      {value.split(/(\d[\d.,]*)/).map((part, i) =>
        /^\d/.test(part) ? (
          <span key={i} className="num">
            {part}
          </span>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

export function Price({ usd }: { usd: number | null }) {
  return (
    <>
      <span className="tracking-[-0.03em]">$</span>
      <span className="num-price">{usd ?? 0}</span>
    </>
  );
}
