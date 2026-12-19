export const concepts = [
  [
    "Coffee",
    "MORNING DEPT.",
    "Your next coffee|is closer than|you think.",
    "Try a house blend",
    "#48231b",
    "#fff0cb",
    "#df884b",
  ],
  [
    "Food",
    "CRAVE CLUB",
    "Traffic ends.|Hunger doesn’t.",
    "See the lunch menu",
    "#c32219",
    "#fff4c3",
    "#ffbc32",
  ],
  [
    "Fashion",
    "ELSEWHERE STUDIO",
    "Somewhere|between here|and extraordinary.",
    "Explore the collection",
    "#e9dccb",
    "#242326",
    "#915141",
  ],
  [
    "Fitness",
    "REPUBLIC OF MOTION",
    "Make your|next move|count.",
    "Preview a trial class",
    "#c3fc59",
    "#11160c",
    "#444c41",
  ],
  [
    "Events",
    "AFTER HOURS",
    "Your weekend|starts here.",
    "Discover the line-up",
    "#18142e",
    "#fff4d6",
    "#ff8361",
  ],
  [
    "Apps",
    "FLOWDAY",
    "Less waiting.|More living.",
    "Explore the app",
    "#c7e6ff",
    "#102357",
    "#3151c6",
  ],
] as const;
export type Art = {
  index: number;
  image?: ImageBitmap;
  fill: boolean;
  offer: boolean;
  place: string;
};
export function paint(
  canvas: HTMLCanvasElement,
  art: Art,
  progress = 0,
  idea = false,
) {
  const c = canvas.getContext("2d")!;
  const { index, image, fill, offer, place } = art;
  const [, brand, title, action, bg, fg, pop] = concepts[index];
  c.save();
  c.scale(canvas.width / 1024, canvas.height / 576);
  c.fillStyle = image ? "#111" : idea ? "#f9f4e6" : bg;
  c.fillRect(0, 0, 1024, 576);
  if (image) {
    const k = (fill ? Math.max : Math.min)(
      1024 / image.width,
      576 / image.height,
    );
    const w = image.width * k,
      h = image.height * k;
    c.drawImage(image, (1024 - w) / 2, (576 - h) / 2, w, h);
    c.restore();
    return;
  }
  function oval(x: number, y: number, w: number, h: number, color: string) {
    c.fillStyle = color;
    c.beginPath();
    c.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    c.fill();
  }
  function block(
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
    r: number | number[] = 0,
  ) {
    c.fillStyle = color;
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fill();
  }
  if (idea) {
    c.strokeStyle = "#383931";
    c.lineWidth = 3;
    c.setLineDash([9, 8]);
    c.strokeRect(32, 32, 960, 512);
    c.setLineDash([]);
    c.font = "italic 44px Georgia";
    c.fillStyle = "#363930";
    c.fillText(brand, 60, 125, 430);
    for (const [i, line] of title.split("|").entries()) {
      c.font = "italic 48px Georgia";
      c.fillText(line, 60, 220 + i * 62, 436);
    }
    c.beginPath();
    c.moveTo(68, 480);
    c.quadraticCurveTo(340, 530, 537, 407);
    c.lineTo(509, 410);
    c.moveTo(537, 407);
    c.lineTo(528, 437);
    c.stroke();
    c.translate(748, 274);
    c.rotate(-0.23);
    const shapes = [
      "M120 -50 Q248 -102 207 -4 Q187 43 142 49 M-155 0 A155 155 0 1 0 155 0 A155 155 0 1 0 -155 0 M-132 0 A132 132 0 1 0 132 0 A132 132 0 1 0 -132 0 M0 92 Q-116 8 -60 -49 Q-18 -76 0 -23 Q31 -80 62 -51 Q109 12 0 92 M-175 141 C-125 101 -120 206 -171 194 C-195 189 -208 158 -175 141 M-170 139 Q-165 175 -147 186",
      "M-165 -30 Q-142 -229 64 -141 Q151 -116 163 -30Z M-160 -18 Q-145 22 -100 0 T-20 0 T60 0 T150 -18 L163 83 H-165Z M-160 96 H158 Q140 190 -106 153 Q-154 146 -160 96",
      "M-72 -60 V-121 Q0 -273 72 -121 V-60 M-153 -79 H150 L169 153 H-170Z M-150 -79 Q-65 145 150 -79 M-17 28 H17 V58 H-17Z",
      "M-130 -25 H130 V25 H-130Z M90 -130 H135 V130 H90Z M144 -98 H188 V98 H144Z M-90 -130 H-135 V130 H-90Z M-144 -98 H-188 V98 H-144Z",
      "M-174 0 A174 174 0 1 0 174 0 A174 174 0 1 0 -174 0 M-138 0 A138 138 0 1 0 138 0 A138 138 0 1 0 -138 0 M-49 0 A49 49 0 1 0 49 0 A49 49 0 1 0 -49 0",
      "M-98 -180 H98 V180 H-98Z M-70 -120 H70 V-40 H-70Z M-70 -10 H66 M-70 30 H66 M-70 70 H66 M-32 151 H32",
    ];
    const path = new Path2D(shapes[index]);
    c.stroke(path);
    c.translate(4, 2);
    c.rotate(0.018);
    c.lineWidth = 1.5;
    c.stroke(path);
    c.restore();
    return;
  }
  c.save();
  c.translate(offer ? 210 : 806, 300 - 30 * Math.sin(progress * Math.PI));
  c.rotate(-0.23 + progress * 0.23);
  c.scale(offer ? 0.77 : 1, offer ? 0.77 : 1);
  const shade = c.createRadialGradient(-60, -80, 20, 0, 0, 236);
  shade.addColorStop(0, fg);
  shade.addColorStop(0.7, pop);
  shade.addColorStop(1, bg);
  c.fillStyle = shade;
  c.beginPath();
  c.arc(0, 0, 238, 0, 7);
  c.fill();
  c.shadowColor = "#0006";
  c.shadowBlur = 24;
  c.shadowOffsetY = 18;
  if (index === 0) {
    oval(0, 0, 194, 194, fg);
    block(88, -38, 100, 76, "#fff9eb", 34);
    oval(0, 0, 143, 143, "#fff9eb");
    oval(0, 0, 132, 132, "#8d4825");
    oval(0, 0, 124, 124, "#c88045");
    c.shadowColor = "transparent";
    for (let j = 0; j < 8; j++)
      for (const side of [-1, 1]) {
        c.save();
        c.translate(side * (37 - j * 3), -75 + j * 19);
        c.rotate(side * -0.46);
        oval(0, 0, 53 - j * 4, 10, fg);
        c.restore();
      }
    oval(0, 0, 4, 98, fg);
  } else if (index === 1) {
    oval(0, 100, 175, 62, pop);
    block(-170, 12, 340, 93, "#57251a", 46);
    for (let i = -145; i < 160; i += 45) oval(i, 17, 42, 24, "#8fb436");
    block(-184, -132, 368, 140, pop, [126, 126, 24, 24]);
    for (let i = 0; i < 22; i++)
      oval(Math.sin(i * 5) * 110, -114 + i * 4, 6, 3, fg);
  } else if (index === 2) {
    block(-75, -185, 150, 224, fg, 74);
    block(-60, -168, 120, 204, bg, 60);
    block(-162, -80, 324, 250, pop, 30);
    block(-160, -80, 320, 120, "#b5694f", 36);
    block(-22, 12, 44, 55, "#e9c085", 7);
  } else if (index === 3) {
    c.rotate(-0.48);
    block(-170, -18, 340, 36, "#ccc", 10);
    for (const side of [-1, 1])
      for (let i = 0; i < 3; i++)
        block(
          side * (98 + i * 40) - 19,
          -143 + i * 30,
          38,
          286 - i * 60,
          i === 1 ? "#292e22" : fg,
          18,
        );
  } else if (index === 4) {
    for (let j = 0; j < 12; j++) {
      c.rotate(0.27);
      oval(0, 0, 183 - j * 6, 181 - j * 6, j % 2 ? bg : pop);
    }
    oval(0, 0, 62, 62, fg);
    oval(0, 0, 12, 12, bg);
  } else {
    block(-128, -224, 256, 448, fg, 40);
    block(-118, -214, 236, 428, "white", 33);
    block(-97, -174, 194, 130, pop, 22);
    c.fillStyle = "white";
    c.font = "bold 36px Arial";
    c.fillText("Today", -74, -97);
    for (let i = 0; i < 4; i++) {
      oval(-74, -3 + i * 55, 13, 13, pop);
      block(-47, -10 + i * 55, 130, 14, bg, 6);
    }
  }
  c.restore();
  const x = offer ? 405 : 43;
  c.fillStyle = fg;
  c.font = "bold 27px monospace";
  c.fillText(brand, x, 70);
  c.font = index === 2 || index === 0 ? "bold 76px Georgia" : "900 78px Arial";
  (offer ? action.split(/ (?=[^ ]+ [^ ]+$)/) : title.split("|")).forEach(
    (line, i) => c.fillText(line, x, 204 + i * 78, 560),
  );
  c.font = "bold 26px Arial";
  c.fillText(
    place || (offer ? "Preview the offer" : action + "  ↗"),
    x,
    510,
    420,
  );
  if (offer) {
    block(844, 406, 134, 134, "white");
    for (let i = 0; i < 13; i++)
      for (let j = 0; j < 13; j++)
        if ((i * j + i + j * j) % 7 < 3)
          block(852 + i * 9, 414 + j * 9, 9, 9, "black");
  }
  c.restore();
}
