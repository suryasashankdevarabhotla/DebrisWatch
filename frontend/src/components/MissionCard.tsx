import { ownerFields } from "../engine/selectedObject";
import { palette, type Group } from "../engine/categories";
import { KeyDot } from "./CategoryMenu";
import { useEffect, useRef, type CSSProperties } from "react";
import { Cartographic, Cartesian3, Math as Geo } from "cesium";
import type { Satellite, Frame } from "../engine/world";

const roles: Record<string, [string, string]> = {
  COM: [
    "Communications",
    "Relay voice, data or other communications between distant locations.",
  ],
  IMG: [
    "Optical Earth imaging",
    "Capture images of the surface using reflected light.",
  ],
  "IMG-R": [
    "Radar Earth imaging",
    "Map the surface with radar, including through cloud cover.",
  ],
  NAV: ["Navigation", "Provide positioning and timing signals to receivers."],
  MET: [
    "Weather imaging",
    "Observe cloud systems and atmospheric conditions for weather forecasting.",
  ],
  "MET-RO": [
    "Atmospheric sounding",
    "Study the atmosphere by measuring changes in radio signals.",
  ],
  TECH: [
    "Technology demonstration",
    "Test new systems or techniques in the space environment.",
  ],
  SIG: ["Signal observation", "Observe and study radio signals from orbit."],
  SCI: [
    "Scientific research",
    "Collect measurements for scientific investigations in space.",
  ],
  EOSCI: [
    "Earth science",
    "Measure physical processes on Earth and in its atmosphere.",
  ],
  AST: [
    "Astronomy",
    "Observe celestial objects from above Earth's atmosphere.",
  ],
  EW: ["Early warning", "Provide early warning observations from orbit."],
  CAL: [
    "Calibration",
    "Provide a reference for calibrating scientific or tracking instruments.",
  ],
  GEOD: ["Geodesy", "Study Earth's shape, gravity or motion."],
  SS: [
    "Human spaceflight",
    "Support crews or orbital infrastructure for human spaceflight.",
  ],
  BIO: [
    "Life sciences",
    "Investigate how living systems respond to spaceflight.",
  ],
  MGRAV: [
    "Microgravity research",
    "Study experiments in near-weightless conditions.",
  ],
};

function describe(s: Satellite, code?: string) {
  const name = s.OBJECT_NAME;
  if (Number(s.NORAD_CAT_ID) === 25544)
    return [
      "International Space Station",
      "Host astronauts and experiments in microgravity aboard an orbiting laboratory.",
    ];
  if (Number(s.NORAD_CAT_ID) === 20580)
    return [
      "Hubble Space Telescope",
      "Observe stars, galaxies and planets from above Earth’s atmosphere.",
    ];
  if (/^STARLINK[- ]/.test(name))
    return [
      "Starlink communications satellite",
      "Provide broadband internet through a network of low-orbit satellites.",
    ];
  if (/^(ONEWEB|KUIPER|QIANFAN)[- ]/.test(name))
    return [
      "Broadband communications satellite",
      "Extend internet access through a constellation of orbiting relays.",
    ];
  if (/^SENTINEL-2/.test(name))
    return [
      "Earth observation satellite",
      "Use multispectral images to monitor vegetation, land and coastal waters.",
    ];
  const labels = code
    ?.replace(/[?*]/g, "")
    .split("/")
    .map((c) => roles[c])
    .filter(Boolean);
  if (!labels?.length)
    return [
      "Public catalogue object",
      "Mission purpose unavailable in the local catalogue.",
    ];
  return [
    (code?.includes("?") ? "Possible role · " : "") +
      labels.map((r) => r[0]).join(" / "),
    labels.map((r) => r[1]).join(" "),
  ];
}

export function missionSummary(sat: Satellite, group: Group, code?: string) {
  return group === "agriculture"
      ? [
          "Earth observation",
          "Monitor crops, vegetation and land use with multispectral imagery.",
        ]
      : group === "mapping" && code === "IMG"
        ? [
            "Cartographic imaging",
            "Map terrain, infrastructure and changing land use.",
          ]
        : describe(sat, code);
}

export function MissionCard({
  sat,
  group,
  code,
  frame,
  index,
  anchor,
  pinned,
  close,
  showAlerts,
  hasPath,
  preferLeft,
  health, encounter,
  onAskAI,
  onRunSimulation,
  onTrackSatellite,
}: {
  sat: Satellite;
  group: Group;
  code?: string;
  frame: Frame | null;
  index: number;
  anchor: { x: number; y: number };
  pinned: boolean;
  close: () => void;
  showAlerts: () => void;
  hasPath: boolean;
  preferLeft: boolean;
  health: string;
  encounter: string;
  onAskAI?: () => void;
  onRunSimulation?: () => void;
  onTrackSatellite?: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || pinned) return;
    function place() {
      if (!el) return;
      const w = el.offsetWidth,
        h = el.offsetHeight;
      el.style.left =
        Math.max(
          10,
          Math.min(
            innerWidth - w - 10,
            anchor.x + w + 28 < innerWidth && !(preferLeft && anchor.x > w + 28)
              ? anchor.x + 18
              : anchor.x - w - 18,
          ),
        ) + "px";
      el.style.top =
        Math.max(10, Math.min(innerHeight - h - 10, anchor.y - 34)) + "px";
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    return () => observer.disconnect();
  }, [anchor, pinned, preferLeft]);
  const [description, goal] = missionSummary(sat, group, code);
  const owner = ownerFields(sat);
  const offset = index * 3;
  const geo =
    frame && Number.isFinite(frame.xyz[offset])
      ? Cartographic.fromCartesian(
          new Cartesian3(
            frame.xyz[offset],
            frame.xyz[offset + 1],
            frame.xyz[offset + 2],
          ),
        )
      : null;
  const period = 1440 / Number(sat.MEAN_MOTION);
  const inclination = Number(sat.INCLINATION);
  const orbit = inclination > 90 ? "Retrograde" : "Prograde";
  const shape =
    Number(sat.ECCENTRICITY) < 0.01 ? "near-circular" : "elliptical";
  const alt = geo ? geo.height / 1000 : null;
  const style: CSSProperties = pinned ? {} : { pointerEvents: "none" };
  return (
    <aside
      ref={ref}
      className={"glass mission-card " + (pinned ? "pinned" : "hovering")}
      style={style}
      aria-label="Satellite information"
    >
      {pinned && (
        <button
          className="mini-close"
          onClick={close}
          aria-label="Close satellite card"
        >
          ×
        </button>
      )}
      <div className="kicker">
        NORAD {sat.NORAD_CAT_ID} · {sat.OBJECT_ID}
      </div>
      <h2>{sat.OBJECT_NAME}</h2>
      <div className="group-name">
        <KeyDot group={group} />
        {palette[group][0]}
      </div>
      {group === "inactive" && (
        <small>Listed inactive on 12 Dec 2026 · archived orbit</small>
      )}
      <b>
        {group === "inactive" ? "Former mission · " : ""}
        {description}
      </b>
      <p>{goal}</p>
      <div className="path-label">
        {orbit} · {shape}
        {hasPath ? " · 30 min forecast" : ""}
      </div>
      <dl className="orbit-stats">
        <div>
          <dt>Altitude</dt>
          <dd>{alt === null ? "—" : alt.toFixed(1) + " km"}</dd>
        </div>
        <div>
          <dt>Speed</dt>
          <dd>
            {geo && frame ? frame.speed[index].toFixed(2) + " km/s" : "—"}
          </dd>
        </div>
        <div>
          <dt>Inclination</dt>
          <dd>{inclination.toFixed(2)}°</dd>
        </div>
        <div>
          <dt>Period</dt>
          <dd>{period.toFixed(1)} min</dd>
        </div>
      </dl>
      {pinned ? (
        <>
          <dl className="extra-stats">
            <div>
              <dt>Eccentricity</dt>
              <dd>{Number(sat.ECCENTRICITY).toFixed(5)}</dd>
            </div>
            <div>
              <dt>Mean motion</dt>
              <dd>{Number(sat.MEAN_MOTION).toFixed(3)} rev/day</dd>
            </div>
            <div>
              <dt>Apogee / Perigee</dt>
              <dd>
                {(() => {
                  const mm = Math.max(0.05, Number(sat.MEAN_MOTION));
                  const ecc = Math.max(0, Math.min(0.99, Number(sat.ECCENTRICITY)));
                  const nRad = (mm * 2 * Math.PI) / 86400;
                  const aKm = Math.cbrt(398600.4418 / (nRad * nRad));
                  return `${(aKm * (1 + ecc) - 6378.137).toFixed(0)} / ${(aKm * (1 - ecc) - 6378.137).toFixed(0)} km`;
                })()}
              </dd>
            </div>
            <div>
              <dt>Health status</dt>
              <dd>{health}</dd>
            </div>
            <div>
              <dt>Country · operator</dt>
              <dd>{owner.country} · {owner.operator}</dd>
            </div>
            <div>
              <dt>Operational status</dt>
              <dd>{group === "inactive" ? "Listed inactive" : owner.status}</dd>
            </div>
          </dl>
          <p className="mission-risk"><strong>Close approaches</strong> · {encounter}</p>
          <details>
            <summary>More parameters</summary>
            {geo && (
              <p>
                {Geo.toDegrees(geo.latitude).toFixed(3)}° latitude ·{" "}
                {Geo.toDegrees(geo.longitude).toFixed(3)}° longitude
              </p>
            )}
            {frame && (
              <p>
                SGP4 prediction at{" "}
                {new Date(frame.time)
                  .toISOString()
                  .slice(0, 19)
                  .replace("T", " ")}{" "}
                UTC. Speed in the inertial frame.
              </p>
            )}
            <dl>
              {Object.entries(sat).map(([k, v]) => (
                <div key={k}>
                  <dt>{k.replaceAll("_", " ").toLowerCase()}</dt>
                  <dd>{String(v)}</dd>
                </div>
              ))}
            </dl>
            <small>
              Orbit · CelesTrak GP {code ? " · Mission class · GCAT" : ""}
            </small>
          </details>
          <div className="dw-mission-actions">
            {onAskAI && (
              <button type="button" className="ask-ai" onClick={onAskAI}>
                Ask AI
              </button>
            )}
            <button type="button" onClick={showAlerts}>
              View alerts
            </button>
            {onRunSimulation && (
              <button type="button" onClick={onRunSimulation}>
                Run simulation
              </button>
            )}
            {onTrackSatellite && (
              <button type="button" onClick={onTrackSatellite}>
                Track satellite
              </button>
            )}
          </div>
        </>
      ) : (
        <small>Click for more parameters</small>
      )}
    </aside>
  );
}
