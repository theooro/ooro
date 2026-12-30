import { useId } from "react";

export function Auto({ view }: { view: number }) {
  const id = useId();
  return (
    <svg
      viewBox="0 0 720 450"
      aria-hidden="true"
      className="drawing"
      stroke="#23281f"
      strokeWidth="2.6"
      strokeLinejoin="round"
      fill="#fffcf0"
    >
      <defs>
        <linearGradient id={id + "paint"} x2=".28" y2="1">
          <stop stopColor="#87bc8f" />
          <stop offset=".4" stopColor="#39815b" />
          <stop offset=".95" stopColor="#174531" />
        </linearGradient>
        <linearGradient id={id + "roof"} x2=".08" y2="1">
          <stop stopColor="#ffe59a" />
          <stop offset=".28" stopColor="#f4be37" />
          <stop offset="1" stopColor="#a15b10" />
        </linearGradient>
        <pattern id={id} width="6" height="5" patternUnits="userSpaceOnUse">
          <path d="M0 5 6 0" strokeWidth=".8" />
        </pattern>
      </defs>
      {view === 1 || view === 2 ? (
        <g>
          {view === 1 && <g>
          <path d="M30 440 90 46Q360 -6 630 46L690 440Z" fill="#b4b49d" />
          <path d="M54 362 103 63Q360 11 617 63L666 362Z" />
          <path
            d="M150 32V432M570 32V432M44 259H676M12 333H708"
            strokeWidth="14"
          />
          <path d="M118 217Q360 200 602 217L587 87Q360 46 133 87Z" fill="#d9e9de"/>
          <path d="M284 300L251 193Q245 164 321 144Q294 63 359 65Q426 63 399 144Q476 159 466 193L438 300" fill="#886d55"/>
          <path d="M143 167H577M143 288H577" strokeWidth="10"/>
          <rect
            x="268"
            y="279"
            width="184"
            height="126"
            rx="17"
            fill="#46443a"
          />
          </g>}
          <rect
            x={view === 1 ? 162 : 36}
            y={view === 1 ? 96 : 38}
            width={view === 1 ? 396 : 648}
            height={view === 1 ? 234 : 375}
            rx="16"
            fill="#151a17"
          />
          <image href="/ooro-mark.svg" x="354" y={view===1?318:400} width="12" height="12"/>
        </g>
      ) : (
        <g>
          <path
            d="M38 381 645 401M75 393 575 411M22 400 495 422M42 361 594 389"
            opacity=".4"
            strokeWidth="1"
          />
          <ellipse
            cx="365"
            cy="388"
            rx="291"
            ry="18"
            fill={`url(#${id})`}
            stroke="none"
          />
          <g strokeWidth="1" opacity=".5" fill="none">
            <path d="M45 70H682M67 47V391M629 52V419M142 371 692 315M25 298 608 353M155 26 425 47" />
          </g>
          {[
            [169, 323, 43],
            [561, 344, 51],
            [109, 341, 51],
          ].map(([x, y, r]) => (
            <g key={x} transform={`translate(${x} ${y})`}>
              <ellipse cx="14" rx={r * 0.81} ry={r} fill="#161914" />
              <ellipse rx={r * 0.76} ry={r} fill="#393a32" />
              <ellipse rx={r * 0.57} ry={r * 0.77} fill={`url(#${id})`} />
              <ellipse rx={r * 0.43} ry={r * 0.6} />
              <ellipse rx="10" ry="14" fill="#54554b" />
              {Array.from({ length: 6 }, (_, i) => (
                <circle
                  key={i}
                  cx={Math.sin(i * 1.047) * 17}
                  cy={Math.cos(i * 1.047) * 24}
                  r="2.6"
                />
              ))}
            </g>
          ))}
          <path
            d="M125 280 205 255 624 276 606 331 254 361 163 337Z"
            fill="#2d332d"
          />
          <path d="M180 285 298 253 600 270 456 314 227 328Z" fill="#b4ada0" />
          <path d="M352 256 531 265 472 295 297 287Z" fill={`url(#${id})`} />
          <path
            d="M483 237 469 134Q470 113 493 112L590 119 607 256Z"
            fill="#484941"
          />
          <path
            d="M431 239Q424 226 445 221L555 215 596 230 509 260 439 258Z"
            fill="#70604d"
          />
          <path d="M199 256 211 208 283 200 275 269Z" fill="#434237" />
          <path
            d="M223 203 218 138Q217 129 229 129L280 132 289 232 247 239Z"
            fill="#282b23"
          />
          <path
            d="M183 96 236 330M305 102 302 314M474 84 497 252M560 91 588 269"
            strokeWidth="9"
          />
          <path
            d="M282 260 466 261 502 244M207 185 171 190 135 168"
            fill="none"
            strokeWidth="7"
          />
          <path
            d="M440 264 473 246 497 160 584 125 634 155 648 298Q647 324 618 333C606 255 511 257 504 341L436 348Z"
            fill={`url(#${id}paint)`}
          />
          <path
            d="M448 277 590 257 642 263M453 285 562 270M461 335 496 329M603 275 638 280M613 288 638 292M619 299 637 302"
            fill="none"
          />
          <path d="M218 318 451 300 445 349 216 366Z" fill="#367854" />
          <path d="M223 335 443 318 423 334 236 352Z" fill="#282c24" />
          <path d="M66 225Q66 126 117 84L213 79 190 222Z" fill="#e6c757" />
          <path
            d="M73 197Q85 108 117 102L197 105 174 203Z"
            fill="#dfe8e4"
            strokeWidth="7"
          />
          <path
            d="M101 185 158 115M118 183 171 125"
            stroke="white"
            strokeWidth="8"
          />
          <path
            d="M93 194 142 150 163 132M126 162 163 132"
            fill="none"
            strokeWidth="4"
          />
          <path
            d="M54 308Q39 255 69 205L177 207 213 185 233 318 218 343 175 337Q162 256 54 308Z"
            fill={`url(#${id}paint)`}
          />
          <path
            d="M183 210 204 319M55 227Q114 239 177 229M54 272 174 273"
            fill="none"
          />
          <path
            d="M57 302Q100 252 158 288L175 328Q108 309 53 328Z"
            fill="#559876"
          />
          <path d="M62 312Q114 284 167 313M50 329 112 320" fill="none" />
          {[77, 149].map((x) => (
            <g key={x}>
              <ellipse cx={x} cy="254" rx="17" ry="19" fill="#272d24" />
              <ellipse cx={x} cy="254" rx="12" ry="14" />
              <path d={`M${x - 7} 257l9 -10`} strokeWidth="4" />
            </g>
          ))}
          <path d="M180 203 227 148M77 196 47 159" strokeWidth="5" />
          <rect x="211" y="115" width="30" height="46" rx="9" fill="#353830" />
          <rect x="32" y="126" width="25" height="39" rx="9" />
          <g>
              <path
                d="M99 97Q121 46 197 44L490 34Q602 28 629 97L641 253 582 250 558 119 456 105 306 108 210 117Z"
                fill={`url(#${id}roof)`}
              />
              <path
                d="M103 93Q328 68 531 76Q600 75 625 103L634 248 603 239 572 111Q393 91 211 116Z"
                fill={`url(#${id})`}
              />
              <path
                d="M115 99Q343 86 536 91Q594 100 597 160L611 252M191 48 204 91M510 38 544 89"
                fill="none"
                strokeDasharray="5 4"
              />
              <path
                d="M111 100 210 113Q403 91 555 105"
                fill="none"
                strokeWidth="6"
              />
          </g>
          <path
            d="M310 109V290M391 106V284M310 232L391 228"
            strokeWidth="6"
            fill="none"
          />
          {/* Side-on cutaway: show an internal metal partition, not an ad panel facing the street. */}
          <path d="M310 151V237M388 151V237M310 151H388M310 237H388M310 191H388" fill="none" stroke="#a3a293" strokeWidth="3" />
          <path d="M317 156V231M381 156V231" fill="none" stroke="#55584e" strokeWidth="2" />
          {/* From outside, only the enclosure's narrow profile is visible; the screen face points to the passenger bench. */}
          <rect x="333" y="145" width="19" height="80" rx="5" fill="#343a34" />
          <path d="M336 154H349M336 216H349M325 160 333 160M325 209 333 209M352 160 361 160M352 209 361 209" fill="none" stroke="#9ba293" strokeWidth="2" />
          <image href="/ooro-mark.svg" x="337" y="177" width="11" height="11" />
          <path
            className="trace"
            pathLength="1"
            d="M361 138 409 18H675M501 266 671 322V382M283 305 325 402H488"
            fill="none"
            strokeWidth="1.6"
          />
        </g>
      )}
    </svg>
  );
}
