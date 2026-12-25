import type { Camera } from "cesium";
import type { Nearby, Target } from "./gestureSelection";
import type { HandAction } from "./handPoses";
import type { SupportedLanguage } from "../types/ai";
import type { Satellite } from "./world";

// A pinch drags the visible surface. The camera must orbit in the opposite
// direction on both axes, as it does for Cesium's native mouse drag.
export function dragGlobe(
  camera: Pick<Camera, "rotateRight" | "rotateUp">,
  dx: number,
  dy: number,
  gain: number,
) {
  const angle = (delta: number) => Math.max(-0.12, Math.min(0.12, -delta)) * gain;
  if (dx) camera.rotateRight(angle(dx));
  if (dy) camera.rotateUp(angle(dy));
}

export type GlobeControl = {
  available: boolean;
  move: (theta: number, phi: number, zoom: number) => void;
  nearby: Nearby;
  pick: (target: Target) => boolean;
  gesture: (action: HandAction) => string;
  selectedAnswer: (kind: "explain" | "risk") => string;
  reset: () => void;
  showAlerts: () => void;
  screen: () => void;
  demo: (id: string) => void;
  focus: (norad: number) => void;
  trajectory: () => void;
};
export type BrunoAction =
  | "explain"
  | "risk"
  | "earth"
  | "alerts"
  | "screen"
  | "report"
  | "demo8"
  | "demo9"
  | "path"
  | "nemo"
  | "iss"
  | "hubble";
export const speechLocale = { en: "en-US", te: "te-IN", hi: "hi-IN" };
export function wakeCommand(raw: string): string | null {
  const wake =
    /^(?:(?:hey|hi|hello|हे|हेलो|హే|హలో)[ ,]+)?(?:bruno|ब्रूनो|బ్రూనో)(?=$|[\s,.!?।:])/iu;
  const text = raw.trim();
  return wake.test(text)
    ? text.replace(wake, "").replace(/^[\s,.!?।:]+/u, "")
    : null;
}

// Short, unambiguous in-app requests only. Questions and follow-ups go to chat.
export function command(raw: string): BrunoAction | null {
  const text = raw
    .trim()
    .toLowerCase()
    .replace(/[.!?।]+$/u, "")
    .replace(/\s+/g, " ");
  for (const [kind, pattern] of patterns) if (pattern.test(text)) return kind;
  return null;
}
const patterns: [BrunoAction, RegExp][] = [
  ["explain", /^(?:explain|describe|tell me about) (?:this|that|the selected|my selected) satellite$/],
  ["risk", /^(?:(?:check|show|tell me|what is) (?:the )?(?:its |this satellite['’]s |the selected satellite['’]s )collision risk|check collision risk (?:for|of) (?:this|the selected) satellite)$/],
  [
    "earth",
    /^(?:(?:show (?:me )?(?:the )?|reset )(?:whole (?:earth|globe)|earth|globe|view)|reset view|पूरी पृथ्वी दिखाओ|భూమి చూపించు)$/,
  ],
  [
    "alerts",
    /^(?:(?:show|open|read) (?:the )?(?:current |my )?alerts|अलर्ट दिखाओ|హెచ్చరికలు చూపించు)$/,
  ],
  [
    "screen",
    /^(?:(?:open|show) (?:global |collision |global collision )?screening|स्क्रीनिंग खोलो|స్క్రీనింగ్ తెరువు)$/,
  ],
  [
    "report",
    /^(?:(?:export|generate|download) (?:a |the )?(?:pdf |chat )?report|रिपोर्ट बनाओ|రిపోర్ట్ తయారు చేయి)$/,
  ],
  [
    "demo8",
    /^(?:(?:run|start|open) (?:demo (?:8|eight)|(?:a )?(?:battery|thermal) (?:demo|simulation))|डेमो आठ चलाओ|డెమో ఎనిమిది ప్రారంభించు)$/,
  ],
  [
    "demo9",
    /^(?:(?:run|start|open) (?:demo (?:9|nine)|(?:a |an )?(?:collision|avoidance) (?:demo|simulation))|डेमो नौ चलाओ|డెమో తొమ్మిది ప్రారంభించు)$/,
  ],
  [
    "path",
    /^(?:show (?:its |the )?(?:predicted )?(?:trajectory|orbit|path)|कक्षा दिखाओ|కక్ష్య చూపించు)$/,
  ],
  [
    "nemo",
    /^(?:(?:take me to |show |go to )?point nemo|पॉइंट नीमो (?:दिखाओ|ले चलो)|పాయింట్ నీమో చూపించు)$/,
  ],
  [
    "iss",
    /^(?:(?:show (?:me )?|track |find |locate |focus on )?(?:the )?(?:i\.? ?s\.? ?s|international space station)|आईएसएस दिखाओ|ఐఎస్ఎస్ చూపించు)$/,
  ],
  [
    "hubble",
    /^(?:(?:show (?:me )?|track |locate |find )?(?:the )?hubble(?: space telescope)?|हबल दिखाओ|హబుల్ చూపించు)$/,
  ],
];
export function localAction(
  action: BrunoAction,
  controls: GlobeControl,
  rows: Satellite[],
  selected: boolean,
  lang: SupportedLanguage,
  exportPDF: () => void,
  pointNemo: () => void,
) {
  const say = (en: string, te: string, hi: string) => ({ en, te, hi })[lang];
  switch (action) {
    case "explain":
    case "risk":
      return selected ? controls.selectedAnswer(action) :
        say("Select a satellite first.", "ముందు ఉపగ్రహాన్ని ఎంచుకోండి.", "पहले उपग्रह चुनें।");
    case "earth":
      controls.reset();
      return say(
        "Whole Earth view.",
        "భూమి పూర్తి దృశ్యం.",
        "पूरी पृथ्वी का दृश्य।",
      );
    case "alerts":
      controls.showAlerts();
      return say(
        "Opening alerts and satellite health.",
        "హెచ్చరికలు తెరుస్తున్నాను.",
        "अलर्ट खोल रहा हूँ।",
      );
    case "screen":
      controls.screen();
      return say(
        "Choose a scan window and threshold.",
        "స్కాన్ సమయం, పరిమితి ఎంచుకోండి.",
        "स्कैन समय और सीमा चुनें।",
      );
    case "report":
      exportPDF();
      return say(
        "Requested a PDF of this conversation.",
        "సంభాషణ పీడీఎఫ్ సిద్ధం చేస్తున్నాను.",
        "बातचीत की पीडीएफ तैयार हो रही है।",
      );
    case "demo8":
    case "demo9":
      controls.demo(action === "demo8" ? "demo-8" : "demo-9");
      return say(
        "Starting a fictional exercise.",
        "ఇది ఊహాత్మక అనుకరణ.",
        "यह एक काल्पनिक अभ्यास है।",
      );
    case "path":
      if (!selected)
        return say(
          "Select a satellite first.",
          "ముందు ఉపగ్రహాన్ని ఎంచుకోండి.",
          "पहले उपग्रह चुनें।",
        );
      controls.trajectory();
      return say(
        "Showing the 30-minute prediction.",
        "30 నిమిషాల అంచనా కక్ష్య.",
        "30 मिनट का अनुमानित पथ।",
      );
    case "nemo":
      pointNemo();
      return say(
        "Flying to Point Nemo.",
        "పాయింట్ నీమోకు వెళ్తున్నాను.",
        "पॉइंट नीमो दिखा रहा हूँ।",
      );
    case "iss":
    case "hubble": {
      const n = action === "iss" ? 25544 : 20580;
      const obj = rows.find((x) => Number(x.NORAD_CAT_ID) === n);
      if (!obj)
        return say(
          "Missing from the loaded catalogue.",
          "జాబితాలో లేదు.",
          "सूची में नहीं मिला।",
        );
      controls.focus(n);
      return (
        say(
          "Showing the predicted position of",
          "అంచనా స్థానం",
          "अनुमानित स्थिति",
        ) +
        " " +
        obj.OBJECT_NAME +
        " · NORAD " +
        n
      );
    }
  }
}
