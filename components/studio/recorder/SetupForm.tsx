"use client";

// Choosing what to record from: a USB board, a simulated board or a WebSocket; how its lines are read; where its time comes from;
// and where the recording is saved. The Start button must be the very click that opens the browser's port prompt, so it calls the
// recorder directly.

import { useEffect, useMemo, useState } from "react";
import { Cable, Radio, Wifi } from "lucide-react";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { BAUD_RATES, forgetKnownPort, listKnownPorts, serialSupport, type KnownPort } from "@/lib/dataHub/streaming/device";
import { useRecorder } from "@/lib/dataHub/streaming/recorderService";
import { SENSOR_DATASET_TAG } from "@/lib/dataHub/streaming/recordingFrame";
import { SCENARIO_BY_ID, SIMULATOR_SCENARIOS, type SimulatorScenario } from "@/lib/dataHub/streaming/simulator";
import { buildStartOptions, loadSetup, parseLabels, saveSetup, type SetupState, type SourceKind } from "@/lib/dataHub/streaming/setupModel";
import { Callout, HubButton, Panel, Segmented, hubInputClass, hubSelectClass } from "@/components/studio/datahub/ui/hub";
import { RecoverList } from "./RecoverList";

function Field({ label, hint, children, className }: { label: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`flex flex-col gap-1 ${className ?? ""}`}>
      <span className="text-[11.5px] font-semibold text-foreground/90">{label}</span>
      {children}
      {hint && <span className="text-[11px] leading-snug text-muted-foreground">{hint}</span>}
    </label>
  );
}

const SOURCE_CARDS: { id: SourceKind; title: string; text: string; icon: typeof Cable }[] = [
  { id: "serial", title: "USB board", text: "Arduino, ESP32, Raspberry Pi Pico, micro:bit and other boards that print readings over USB.", icon: Cable },
  { id: "simulator", title: "Simulated board", text: "No hardware needed. A pretend sensor that prints real-looking readings, to learn the whole path.", icon: Radio },
  { id: "websocket", title: "WebSocket", text: "A board on Wi-Fi sending readings to a wss:// address, or a bridge on your own computer.", icon: Wifi },
];

export function SetupForm({ onStarted }: { onStarted?: () => void }) {
  const [state, setState] = useState<SetupState>(() => loadSetup());
  const [problem, setProblem] = useState<string | null>(null);
  const [ports, setPorts] = useState<KnownPort[]>([]);
  const [starting, setStarting] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const datasets = useDatasetStore((s) => s.datasets);
  const patch = (next: Partial<SetupState>) => setState((s) => ({ ...s, ...next }));
  const unsupported = serialSupport();

  useEffect(() => {
    let alive = true;
    void listKnownPorts().then((list) => alive && setPorts(list));
    return () => {
      alive = false;
    };
  }, []);

  const sensorDatasets = useMemo(
    () => Object.values(datasets).filter((d) => !d.deletedAt && !d.archivedAt && d.tags?.includes(SENSOR_DATASET_TAG)).sort((a, b) => b.updatedAt - a.updatedAt),
    [datasets],
  );
  const labelCount = parseLabels(state.labels).length;

  const start = () => {
    const built = buildStartOptions(state);
    if (!built.ok) {
      setProblem(built.problem);
      return;
    }
    setProblem(null);
    saveSetup(state);
    setStarting(true);
    // Called straight from the click: the browser shows its port prompt only for a click.
    void useRecorder
      .getState()
      .start(built.options)
      .then(() => onStarted?.())
      .catch((error: unknown) => setProblem(error instanceof Error ? error.message : String(error)))
      .finally(() => setStarting(false));
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-2 sm:grid-cols-3">
        {SOURCE_CARDS.map((card) => {
          const Icon = card.icon;
          const active = state.source === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => patch({ source: card.id })}
              className={`flex flex-col gap-1 rounded-[10px] border p-3 text-left transition-colors ${active ? "border-primary/60 bg-primary/[0.08]" : "border-border hover:border-primary/30"}`}
              aria-pressed={active}
            >
              <span className="flex items-center gap-2 text-[13px] font-semibold"><Icon className="h-4 w-4" />{card.title}</span>
              <span className="text-[11.5px] leading-snug text-muted-foreground">{card.text}</span>
            </button>
          );
        })}
      </div>

      {state.source === "serial" && (
        <Panel className="flex flex-col gap-3 p-3">
          {unsupported && <Callout tone="warn">{unsupported}</Callout>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Baud rate" hint="Must match Serial.begin(…) in the sketch. 9600 and 115200 are the usual ones.">
              <select className={hubSelectClass} value={state.baudRate} onChange={(e) => patch({ baudRate: Number(e.target.value) })}>
                {BAUD_RATES.map((b) => <option key={b} value={b}>{b.toLocaleString()}</option>)}
              </select>
            </Field>
            <Field label="Board" hint={ports.length ? "Boards this browser already allows can be reopened without asking." : "The browser asks which board when you start."}>
              <div className="flex items-center gap-1.5">
                <select className={`${hubSelectClass} min-w-0 flex-1`} value={state.knownPort} onChange={(e) => patch({ knownPort: e.target.value })}>
                  <option value="">Ask me which board</option>
                  {ports.map((p) => <option key={p.key} value={p.key}>{p.name} (USB {p.key})</option>)}
                </select>
                {state.knownPort && (
                  <HubButton size="sm" onClick={() => void forgetKnownPort(state.knownPort).then(() => listKnownPorts()).then((list) => { setPorts(list); patch({ knownPort: "" }); })} title="The browser will ask again next time">Forget</HubButton>
                )}
              </div>
            </Field>
          </div>
          <button type="button" className="self-start text-[11.5px] text-primary underline-offset-2 hover:underline" onClick={() => setShowMore((v) => !v)}>
            {showMore ? "Hide port options" : "More port options…"}
          </button>
          {showMore && (
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Data bits"><select className={hubSelectClass} value={state.dataBits} onChange={(e) => patch({ dataBits: Number(e.target.value) as 7 | 8 })}><option value={8}>8</option><option value={7}>7</option></select></Field>
              <Field label="Stop bits"><select className={hubSelectClass} value={state.stopBits} onChange={(e) => patch({ stopBits: Number(e.target.value) as 1 | 2 })}><option value={1}>1</option><option value={2}>2</option></select></Field>
              <Field label="Parity"><select className={hubSelectClass} value={state.parity} onChange={(e) => patch({ parity: e.target.value as SetupState["parity"] })}><option value="none">None</option><option value="even">Even</option><option value="odd">Odd</option></select></Field>
              <Field label="Flow control"><select className={hubSelectClass} value={state.flowControl} onChange={(e) => patch({ flowControl: e.target.value as SetupState["flowControl"] })}><option value="none">None</option><option value="hardware">Hardware (RTS/CTS)</option></select></Field>
              <Field label="Ignore the first seconds" hint="Many boards restart when the port opens and print a banner."><input className={hubInputClass} type="number" min={0} max={30} step={0.5} value={state.settleSeconds} onChange={(e) => patch({ settleSeconds: Number(e.target.value) })} /></Field>
              <Field label="Send to the board when connected" hint="For a sketch that waits for a command, such as START."><input className={hubInputClass} value={state.sendOnConnect} onChange={(e) => patch({ sendOnConnect: e.target.value })} placeholder="START" /></Field>
              <label className="flex items-center gap-2 text-[11.5px] sm:col-span-3"><input type="checkbox" checked={state.boardsOnly} onChange={(e) => patch({ boardsOnly: e.target.checked })} /> Show only common student boards in the browser&apos;s list</label>
            </div>
          )}
        </Panel>
      )}

      {state.source === "simulator" && (
        <Panel className="flex flex-col gap-3 p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="What it measures">
              <select className={hubSelectClass} value={state.scenario} onChange={(e) => { const id = e.target.value as SimulatorScenario; patch({ scenario: id, simulatorRateHz: SCENARIO_BY_ID[id].defaultRateHz }); }}>
                {SIMULATOR_SCENARIOS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </Field>
            <Field label="Samples per second"><input className={hubInputClass} type="number" min={1} max={2000} value={state.simulatorRateHz} onChange={(e) => patch({ simulatorRateHz: Number(e.target.value) })} /></Field>
          </div>
          <p className="text-[11.5px] leading-snug text-muted-foreground">{SCENARIO_BY_ID[state.scenario].description}</p>
          <label className="flex items-center gap-2 text-[11.5px]"><input type="checkbox" checked={state.simulatorClock} onChange={(e) => patch({ simulatorClock: e.target.checked })} /> Print a millisecond clock (ms:…) first on each line, as many sketches do</label>
        </Panel>
      )}

      {state.source === "websocket" && (
        <Panel className="flex flex-col gap-3 p-3">
          <Field label="Address" hint="Use wss:// for a secure feed, or ws://localhost:8765 for a bridge running on this computer. The server must allow this site. Do not put passwords in the address.">
            <input className={hubInputClass} value={state.url} onChange={(e) => patch({ url: e.target.value })} placeholder="wss://example.com/readings" />
          </Field>
        </Panel>
      )}

      <Panel className="flex flex-col gap-3 p-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Save into" hint={state.appendTo ? "A new session is added under the sessions already there." : undefined}>
            <select className={hubSelectClass} value={state.appendTo} onChange={(e) => patch({ appendTo: e.target.value })}>
              <option value="">A new dataset</option>
              {sensorDatasets.map((d) => <option key={d.id} value={d.id}>Add to “{d.name}”</option>)}
            </select>
          </Field>
          {state.appendTo === "" ? (
            <Field label="Dataset name"><input className={hubInputClass} value={state.datasetName} onChange={(e) => patch({ datasetName: e.target.value })} /></Field>
          ) : (
            <Field label="Session name" hint="Names this recording inside the dataset."><input className={hubInputClass} value={state.session} onChange={(e) => patch({ session: e.target.value })} /></Field>
          )}
        </div>
        {state.appendTo === "" && <Field label="Session name" hint="Names this recording inside the dataset. Each recording you add later is another session."><input className={hubInputClass} value={state.session} onChange={(e) => patch({ session: e.target.value })} /></Field>}
        <label className="flex cursor-pointer items-start gap-2 text-[12px]">
          <input type="checkbox" className="mt-0.5" checked={state.longRecording} onChange={(e) => patch({ longRecording: e.target.checked })} />
          <span><b>A long recording</b><span className="block text-[11px] text-muted-foreground">Write it out in pieces as it goes, so hours of data are not held in memory, and let the dataset be read while it is still recording.</span></span>
        </label>
        {state.longRecording && (
          <Field label="Make the dataset current every (minutes)" hint="A pipeline or PrepFlow reads the newest version of the dataset, which then includes everything recorded so far. 0 means only when you press Publish now, and at the end.">
            <input className={hubInputClass} type="number" min={0} max={720} step={1} value={state.publishEveryMinutes} onChange={(e) => patch({ publishEveryMinutes: Number(e.target.value) })} />
          </Field>
        )}
        <Field label="Labels to press while recording (optional)" hint={`Separate with commas, up to 9. Keys 1–9 set the label for every sample from then on; 0 clears it. ${labelCount ? `${labelCount} label${labelCount === 1 ? "" : "s"}.` : ""}`}>
          <input className={hubInputClass} value={state.labels} onChange={(e) => patch({ labels: e.target.value })} placeholder="idle, wave, shake, tap" />
        </Field>
      </Panel>

      <details className="rounded-[10px] border border-border px-3 py-2">
        <summary className="cursor-pointer text-[12px] font-semibold">How the readings are read</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Format of each line" hint="Automatic looks at the first lines: temp:23.4,hum:51 (Arduino Serial Plotter), a header then numbers, or JSON.">
            <Segmented<SetupState["format"]> value={state.format} onChange={(format) => patch({ format })} size="sm" options={[{ value: "auto", label: "Automatic" }, { value: "plotter", label: "label:value" }, { value: "csv", label: "Columns" }, { value: "jsonl", label: "JSON" }]} />
          </Field>
          <Field label="Where the time comes from" hint="The board's own clock is the most accurate; the computer's clock has a few milliseconds of jitter over USB.">
            <Segmented<SetupState["time"]> value={state.time} onChange={(time) => patch({ time })} size="sm" options={[{ value: "auto", label: "Automatic" }, { value: "device", label: "Board's clock" }, { value: "rate", label: "Fixed rate" }, { value: "computer", label: "Computer" }]} />
          </Field>
          {state.format === "csv" && (
            <>
              <Field label="Channel names, in order"><input className={hubInputClass} value={state.columns} onChange={(e) => patch({ columns: e.target.value })} placeholder="t, ax, ay, az" /></Field>
              <Field label="Separator">
                <div className="flex items-center gap-3">
                  <select className={hubSelectClass} value={state.delimiter} onChange={(e) => patch({ delimiter: e.target.value as SetupState["delimiter"] })}><option value=",">Comma</option><option value="\t">Tab</option><option value=";">Semicolon</option><option value=" ">Spaces</option></select>
                  <label className="flex items-center gap-1.5 text-[11.5px]"><input type="checkbox" checked={state.hasHeader} onChange={(e) => patch({ hasHeader: e.target.checked })} /> first line is a header</label>
                </div>
              </Field>
            </>
          )}
          {state.time === "device" && (
            <>
              <Field label="Clock channel"><input className={hubInputClass} value={state.deviceColumn} onChange={(e) => patch({ deviceColumn: e.target.value })} placeholder="ms" /></Field>
              <Field label="Clock unit"><select className={hubSelectClass} value={state.deviceUnit} onChange={(e) => patch({ deviceUnit: e.target.value as SetupState["deviceUnit"] })}><option value="ms">Milliseconds (millis())</option><option value="us">Microseconds (micros())</option><option value="s">Seconds</option></select></Field>
            </>
          )}
          {state.time === "rate" && <Field label="Samples per second the sketch is written for"><input className={hubInputClass} type="number" min={0.001} value={state.declaredRateHz} onChange={(e) => patch({ declaredRateHz: Number(e.target.value) })} /></Field>}
        </div>
      </details>

      {problem && <Callout tone="danger">{problem}</Callout>}
      <RecoverList />
      <div className="flex items-center gap-3">
        <HubButton variant="gradient" size="lg" busy={starting} disabled={starting || (state.source === "serial" && !!unsupported)} onClick={start}>
          {state.source === "serial" ? "Choose the board and start" : "Start recording"}
        </HubButton>
        <span className="text-[11.5px] text-muted-foreground">Readings stay in this browser. Nothing is sent to DLWAY.</span>
      </div>
    </div>
  );
}
