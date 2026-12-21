type Variant = "bike" | "scooter" | "premium";

const labels: Record<Variant, string> = {
  bike: "Motorbike",
  scooter: "Scooter",
  premium: "Sports bike",
};

const INK = "#15151C";
const VIOLET = "#7C6FF0";
const LIME = "#CFF24E";

function Wheel({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} fill="#fff" stroke={INK} strokeWidth="8" />
      <circle cx={cx} cy={cy} r={r - 9} fill="none" stroke="#B9B3E8" strokeWidth="2" />
      {[0, 45, 90, 135].map((a) => (
        <line
          key={a}
          x1={cx}
          y1={cy - (r - 9)}
          x2={cx}
          y2={cy + (r - 9)}
          stroke="#B9B3E8"
          strokeWidth="1.5"
          transform={`rotate(${a} ${cx} ${cy})`}
        />
      ))}
      <circle cx={cx} cy={cy} r="5" fill={INK} />
    </g>
  );
}

// Commuter motorbike: round headlight, fuel tank, flat seat, visible engine and exhaust
function Motorbike() {
  return (
    <>
      <Wheel cx={80} cy={126} r={30} />
      <Wheel cx={242} cy={126} r={30} />
      {/* swingarm + exhaust */}
      <path d="M80 126 L138 108" stroke={INK} strokeWidth="6" strokeLinecap="round" />
      <path d="M126 122 L70 118 L62 112" stroke="#8A8AA0" strokeWidth="9" strokeLinecap="round" fill="none" />
      {/* engine */}
      <path d="M128 96 H178 L184 126 H138 Z" fill={INK} />
      <rect x="142" y="86" width="26" height="12" rx="3" fill="#3A3A4A" />
      {/* frame */}
      <path d="M132 100 L190 80" stroke={INK} strokeWidth="6" strokeLinecap="round" />
      {/* fuel tank */}
      <path d="M138 80 C140 62 180 58 200 70 L194 86 L142 90 Z" fill={VIOLET} />
      {/* seat */}
      <path d="M92 84 C100 74 124 76 142 78 L140 88 L96 92 Z" fill={INK} />
      {/* rear light + fender */}
      <path d="M88 82 L80 78" stroke="#E5484D" strokeWidth="6" strokeLinecap="round" />
      {/* front fork */}
      <path d="M242 126 L214 66" stroke="#8A8AA0" strokeWidth="7" strokeLinecap="round" />
      <path d="M232 100 C240 92 252 98 254 110" fill="none" stroke={INK} strokeWidth="6" strokeLinecap="round" />
      {/* handlebar */}
      <path d="M214 66 L204 54 L192 52" stroke={INK} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      {/* headlight */}
      <circle cx="226" cy="70" r="10" fill={LIME} stroke={INK} strokeWidth="4" />
    </>
  );
}

// Scooter: small wheels, step-through floorboard, leg shield, body panel under the seat
function Scooter() {
  return (
    <>
      <Wheel cx={84} cy={134} r={24} />
      <Wheel cx={242} cy={134} r={24} />
      {/* rear body */}
      <path
        d="M58 112 C56 86 80 76 118 78 L152 84 L156 110 C150 124 120 128 100 126 C80 128 62 124 58 112 Z"
        fill={INK}
      />
      {/* seat */}
      <path d="M68 76 C80 64 128 64 150 72 L150 82 L70 84 Z" fill="#3A3A4A" />
      {/* floorboard */}
      <path d="M150 116 H208 L212 126 H152 Z" fill={VIOLET} />
      {/* leg shield + front column */}
      <path d="M200 126 C196 100 204 78 214 56 L228 60 C224 84 222 104 224 126 Z" fill={INK} />
      {/* front fork + fender */}
      <path d="M226 62 L242 134" stroke="#8A8AA0" strokeWidth="7" strokeLinecap="round" />
      <path d="M226 112 C236 104 252 108 256 122" fill="none" stroke={VIOLET} strokeWidth="7" strokeLinecap="round" />
      {/* handlebar + mirror */}
      <path d="M214 56 L202 46 L190 46" stroke={INK} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d="M204 46 L206 34" stroke={INK} strokeWidth="3" strokeLinecap="round" />
      <ellipse cx="207" cy="31" rx="6" ry="4" fill="#8A8AA0" />
      {/* headlight + tail light */}
      <path d="M232 60 L242 64 L240 74 L230 72 Z" fill={LIME} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <path d="M58 96 L52 92" stroke="#E5484D" strokeWidth="6" strokeLinecap="round" />
    </>
  );
}

// Sports bike: full fairing, windscreen, clip-on bars, raised tail, big wheels
function SportsBike() {
  return (
    <>
      <Wheel cx={76} cy={128} r={31} />
      <Wheel cx={246} cy={128} r={31} />
      {/* underslung exhaust */}
      <path d="M130 126 L76 126" stroke="#8A8AA0" strokeWidth="9" strokeLinecap="round" />
      {/* swingarm */}
      <path d="M76 128 L136 108" stroke={INK} strokeWidth="6" strokeLinecap="round" />
      {/* engine */}
      <path d="M130 100 H184 L190 128 H142 Z" fill={INK} />
      {/* front fork */}
      <path d="M246 128 L214 80" stroke="#8A8AA0" strokeWidth="7" strokeLinecap="round" />
      {/* tail cowl, raised */}
      <path d="M62 94 C74 78 110 76 152 82 L160 98 L100 104 Z" fill={VIOLET} />
      <path d="M62 94 L56 88" stroke="#E5484D" strokeWidth="6" strokeLinecap="round" />
      {/* rider seat */}
      <path d="M104 88 L150 84 L152 94 L108 98 Z" fill={INK} />
      {/* main fairing */}
      <path d="M150 94 C162 70 196 62 232 78 L252 96 L244 112 L208 118 L168 116 Z" fill={VIOLET} />
      <path d="M170 104 L228 100" stroke={INK} strokeWidth="3" strokeLinecap="round" opacity="0.55" />
      {/* windscreen */}
      <path d="M196 70 C206 56 218 54 226 58 L222 76 Z" fill="#CFE9FF" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      {/* clip-on handlebar */}
      <path d="M212 74 L196 66" stroke={INK} strokeWidth="6" strokeLinecap="round" />
      {/* headlight */}
      <path d="M240 82 L254 90 L248 98 L236 92 Z" fill={LIME} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      {/* front fender */}
      <path d="M236 106 C246 98 262 104 266 120" fill="none" stroke={INK} strokeWidth="6" strokeLinecap="round" />
    </>
  );
}

export default function BikeIllustration({
  variant = "bike",
  className = "",
}: {
  variant?: Variant;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 320 180"
      className={className}
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={labels[variant]}
    >
      <ellipse cx="160" cy="162" rx="135" ry="9" fill="#EDEAFB" />
      {variant === "scooter" ? <Scooter /> : variant === "premium" ? <SportsBike /> : <Motorbike />}
    </svg>
  );
}
