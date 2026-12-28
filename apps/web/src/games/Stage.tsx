import type { GameMode } from "@zhiya/shared";

function River({
  value,
  total,
  wrong,
}: {
  value: number;
  total: number;
  wrong: boolean;
}) {
  const x = (i: number) => 8 + (84 * i) / total + "%";
  return (
    <>
      <svg
        aria-hidden="true"
        className="landscape"
        viewBox="0 0 720 180"
        preserveAspectRatio="none"
      >
        <path
          fill="#d3eee7"
          d="M0 85 Q70 20 170 58 T335 48 T520 39 T720 50 V95 H0Z"
        />
        <path
          fill="#99d6be"
          d="M0 52 Q34 34 94 64 T260 65 T420 72 T621 61 T720 57 V100 H0Z"
        />
        <path fill="#85d5da" d="M0 82 Q162 92 325 83 T720 82V180H0Z" />
        <path
          fill="#6fc7cb"
          d="M0 157 Q120 143 250 160 T541 150 T720 148V180H0Z"
        />
        <path
          fill="none"
          stroke="#e2fcf6"
          strokeWidth="3"
          strokeLinecap="round"
          d="M103 98h29m147 4h48m190-5h30M139 150h41m226 5h55m122-13h39M270 168h17"
        />
        {Array.from({ length: 2 }, (_, i) => (
          <g key={i} transform={i ? "translate(720 0) scale(-1 1)" : ""}>
            <ellipse cx="13" cy="127" rx="91" ry="24" fill="#609f72" />
            <ellipse cx="13" cy="119" rx="91" ry="22" fill="#badf80" />
            <path d="M3 104Q4 80 24 104Q35 87 44 107" fill="#68ae68" />
          </g>
        ))}
      </svg>
      <i className="sun" />
      <i className="cloud" />
      <i className="finish-flag" />
      <div className="river-reeds" aria-hidden />
      <div className="river-reeds far" aria-hidden />
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          aria-hidden
          className={i < value ? "trail-fruit collected" : "trail-fruit"}
          style={{ left: x(i + 1) }}
        />
      ))}
      {Array.from({ length: total - 1 }, (_, i) => (
        <i
          key={i}
          className={"stone" + (value > i ? " crossed" : "")}
          style={{ left: x(i + 1) }}
        />
      ))}
      <div className="jumper" style={{ left: x(value) }}>
        {value > 0 && <i className="ripple" key={"wave" + value} />}
        <svg
          viewBox="0 0 88 78"
          aria-hidden="true"
          key={value}
          className={
            "dino" +
            (wrong
              ? " wobble"
              : value === total
                ? " cheer"
                : value
                  ? " hop"
                  : "")
          }
        >
          <path
            d="M17 51l-1-12 12 3-2-13 12 3-1-13 9 2 3-15 10 9"
            fill="#f4a64a"
          />
          <path
            fill="#349765"
            stroke="#226f54"
            strokeWidth="2"
            strokeLinejoin="round"
            d="M3 42Q20 57 31 33Q35 8 55 10Q73 9 74 25Q87 27 83 39Q81 48 62 47L56 61Q61 70 52 70H45L42 64H32Q33 72 22 69L19 62Q7 60 3 42Z"
          />
          <path fill="#ffecab" d="M34 62Q48 60 50 39Q57 45 63 45Q53 66 34 62" />
          <circle cx="59" cy="25" r="6" fill="white" />
          <circle cx="61" cy="25" r="3.4" fill="#203949" />
          <circle cx="77" cy="31" r="1.8" fill="#203949" />
          <circle cx="53" cy="34" r="4" fill="#ffb59c" />
          <path
            d="M64 36q6 6 13 1M43 45q3 9 11 5"
            stroke="#1a6046"
            fill="none"
            strokeLinecap="round"
            strokeWidth="3"
          />
        </svg>
      </div>
    </>
  );
}

export function Stage({
  mode,
  value,
  total,
  wrong = false,
}: {
  mode: GameMode;
  value: number;
  total: number;
  wrong?: boolean;
}) {
  total = Math.max(1, total);
  value = Math.max(0, Math.min(value, total));
  const tower = mode === "lego_tower";
  const layers = Math.min(10, total);
  const built = Math.floor((value * layers) / total);
  return (
    <div
      role="progressbar"
      aria-label={tower ? "积木塔" : "过河进度"}
      aria-valuemin={0}
      aria-valuenow={value}
      aria-valuemax={total}
      className={"play-stage " + (tower ? "tower" : "bridge")}
    >
      {tower ? (
        <>
          <svg
            className="town"
            viewBox="0 0 640 180"
            preserveAspectRatio="none"
            aria-hidden
          >
            <path
              fill="#fbc687"
              d="M0 160V86H86V103H139V64H172V130H443V100H517V70H604V96H640V160"
            />
            <g fill="#fff4d0">
              {Array.from({ length: 32 }, (_, i) => (
                <rect
                  key={i}
                  x={6 + (i % 16) * 40}
                  y={113 + Math.floor(i / 16) * 20}
                  width="12"
                  height="13"
                  rx="2"
                />
              ))}
            </g>
            <path
              fill="#7cbb86"
              d="M0 145Q27 120 65 136T150 133Q190 112 211 144H441Q479 121 501 144Q542 106 570 136Q610 111 640 137V180H0"
            />
          </svg>
          <div className="crane" aria-hidden>
            {value < total && <i key={value} className="hanging-block" />}
          </div>
          <i className="sun" />
          <i className="cloud" />
          <div className={"stack-base" + (wrong ? " wobble" : "")}>
            {Array.from({ length: built }, (_, i) => (
              <div
                className="brick"
                key={i}
                style={{ height: Math.min(38, 122 / layers) }}
              >
                {[0, 1, 2, 3].map((n) => (
                  <i key={n} />
                ))}
              </div>
            ))}
            {value === total && <div className="tower-roof" aria-hidden />}
          </div>
        </>
      ) : (
        <River value={value} total={total} wrong={wrong} />
      )}
    </div>
  );
}
