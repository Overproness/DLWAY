"use client";

// Choosing what to record from: USB, Bluetooth, an MQTT broker, a WebSocket or a simulated board, one or several; how what arrives is read; where its time comes from;
// and where the recording is saved. The Start button must be the very click that opens the browser's port prompt, so it calls the
// recorder directly.

import { useEffect, useMemo, useState } from "react";
import { Bluetooth, Cable, Network, Plus, Radio, Trash2, Wifi } from "lucide-react";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { listKnownPorts, serialSupport, type KnownPort } from "@/lib/dataHub/streaming/device";
import { bluetoothSupport } from "@/lib/dataHub/streaming/ble";
import { CHECKSUM_LABELS, arduinoSender, frameChannels, frameSize, type ChecksumKind } from "@/lib/dataHub/streaming/binary";
import { useRecorder } from "@/lib/dataHub/streaming/recorderService";
import { SENSOR_DATASET_TAG } from "@/lib/dataHub/streaming/recordingFrame";
import { MAX_BOARDS, buildStartOptions, frameOf, loadSetup, newBoard, parseLabels, saveSetup, type BoardSetup, type SetupState, type SourceKind } from "@/lib/dataHub/streaming/setupModel";
import { Callout, HubButton, Panel, Segmented, hubInputClass, hubSelectClass } from "@/components/studio/datahub/ui/hub";
import { BoardSourceFields, Field } from "./BoardSourceFields";
import { RecoverList } from "./RecoverList";

const SOURCE_CARDS: { id: SourceKind; title: string; text: string; icon: typeof Cable }[] = [
  { id: "serial", title: "USB board", text: "Arduino, ESP32, Raspberry Pi Pico, micro:bit and other boards that print readings over USB.", icon: Cable },
  { id: "bluetooth", title: "Bluetooth", text: "A Bluetooth Low Energy board or module that sends readings without a cable.", icon: Bluetooth },
  { id: "mqtt", title: "MQTT broker", text: "Boards on a network that publish readings to a topic on a broker.", icon: Network },
  { id: "websocket", title: "WebSocket", text: "A board on Wi-Fi sending readings to a wss:// address, or a bridge on your own computer.", icon: Wifi },
  { id: "simulator", title: "Simulated board", text: "No hardware needed. A pretend sensor that prints real-looking readings, to learn the whole path.", icon: Radio },
];

function FrameFields({ state, patch }: { state: SetupState; patch: (next: Partial<SetupState>) => void }) {
  const frame = frameOf(state);
  const good = "problem" in frame ? null : frame;
  return (
    <div className="flex flex-col gap-3 sm:col-span-2">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Fields of one frame, in order" hint="name:type, with u8, i8, u16, i16, u32, i32, f32 or f64. Add *0.001 to scale and +5 or -40 to shift; _ skips bytes.">
          <textarea className={`${hubInputClass} min-h-[54px] font-mono`} value={state.frameFields} onChange={(e) => patch({ frameFields: e.target.value })} placeholder="ms:u32, ax:i16*0.001, ay:i16*0.001, az:i16*0.001" />
        </Field>
        <Field label="Header bytes (hex)" hint="What every frame starts with, so a lost byte spoils one frame and not the rest.">
          <input className={`${hubInputClass} font-mono`} value={state.frameHeader} onChange={(e) => patch({ frameHeader: e.target.value })} placeholder="AA 55" />
        </Field>
        <Field label="Byte order" hint="Arduino, ESP32 and Pico boards are little-endian.">
          <select className={hubSelectClass} value={state.frameLittleEndian ? "little" : "big"} onChange={(e) => patch({ frameLittleEndian: e.target.value === "little" })}>
            <option value="little">Little-endian</option>
            <option value="big">Big-endian</option>
          </select>
        </Field>
        <Field label="Checksum after the fields">
          <select className={hubSelectClass} value={state.frameChecksum} onChange={(e) => patch({ frameChecksum: e.target.value as ChecksumKind })}>
            {(Object.keys(CHECKSUM_LABELS) as ChecksumKind[]).map((k) => <option key={k} value={k}>{CHECKSUM_LABELS[k]}</option>)}
          </select>
        </Field>
        {state.frameChecksum !== "none" && (
          <Field label="Worked out over">
            <select className={hubSelectClass} value={state.frameChecksumCovers} onChange={(e) => patch({ frameChecksumCovers: e.target.value as SetupState["frameChecksumCovers"] })}>
              <option value="fields">The fields</option>
              <option value="frame">The header and the fields</option>
            </select>
          </Field>
        )}
      </div>
      {state.frameFields.trim() !== "" && "problem" in frame && <Callout tone="warn">{frame.problem}</Callout>}
      {good && (
        <>
          <p className="text-[11.5px] text-muted-foreground">Each frame is <b>{frameSize(good)} bytes</b> and holds {frameChannels(good).join(", ")}.</p>
          <details>
            <summary className="cursor-pointer text-[11.5px] text-primary">The Arduino code that sends these frames</summary>
            <pre className="mt-1 max-h-48 overflow-auto rounded-[8px] border border-border bg-card/40 p-2 font-mono text-[11px]">{arduinoSender(good)}</pre>
          </details>
        </>
      )}
    </div>
  );
}

export function SetupForm({ onStarted }: { onStarted?: () => void }) {
  const [state, setState] = useState<SetupState>(() => loadSetup());
  const [problem, setProblem] = useState<string | null>(null);
  const [ports, setPorts] = useState<KnownPort[]>([]);
  const [starting, setStarting] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const datasets = useDatasetStore((s) => s.datasets);
  const patch = (next: Partial<SetupState>) => setState((s) => ({ ...s, ...next }));
  const patchBoard = (index: number, next: Partial<BoardSetup>) => setState((s) => ({ ...s, moreBoards: s.moreBoards.map((b, i) => (i === index ? { ...b, ...next } : b)) }));
  const sources = [state.source, ...state.moreBoards.map((b) => b.source)];
  const unsupported = (sources.includes("serial") ? serialSupport() : null) ?? (sources.includes("bluetooth") ? bluetoothSupport() : null);
  const asks = (state.source === "serial" && !state.knownPort) || (state.source === "bluetooth" && !state.bleDeviceId);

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
      <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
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

      <Panel className="flex flex-col gap-3 p-3">
        {state.moreBoards.length > 0 && (
          <Field label="Name of the first board" hint="Goes into its session name, so the boards can be told apart.">
            <input className={`${hubInputClass} !w-48`} value={state.boardName} onChange={(e) => patch({ boardName: e.target.value })} />
          </Field>
        )}
        <BoardSourceFields board={state} patch={patch} ports={ports} onPorts={setPorts} boardsOnly={state.boardsOnly} />
        {state.source === "bluetooth" && (
          <Field label="Send to the board when connected" hint="For a sketch that waits for a command, such as START."><input className={hubInputClass} value={state.sendOnConnect} onChange={(e) => patch({ sendOnConnect: e.target.value })} placeholder="START" /></Field>
        )}
        {state.source === "serial" && (
          <>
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
          </>
        )}
      </Panel>

      {state.moreBoards.map((board, index) => (
        <Panel key={index} className="flex flex-col gap-3 p-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Name of this board"><input className={`${hubInputClass} !w-48`} value={board.name} onChange={(e) => patchBoard(index, { name: e.target.value })} /></Field>
            <Field label="Source">
              <select className={hubSelectClass} value={board.source} onChange={(e) => patchBoard(index, { source: e.target.value as SourceKind })}>
                {SOURCE_CARDS.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
              </select>
            </Field>
            <span className="flex-1" />
            <HubButton size="sm" onClick={() => patch({ moreBoards: state.moreBoards.filter((_, i) => i !== index) })}><Trash2 className="h-3 w-3" />Remove</HubButton>
          </div>
          <BoardSourceFields board={board} patch={(next) => patchBoard(index, next)} ports={ports} onPorts={setPorts} boardsOnly={state.boardsOnly} further />
        </Panel>
      ))}
      {state.moreBoards.length < MAX_BOARDS - 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <HubButton size="sm" onClick={() => patch({ moreBoards: [...state.moreBoards, newBoard(state, state.moreBoards.length + 2)] })}><Plus className="h-3 w-3" />Read another board at the same time</HubButton>
          <span className="text-[11px] text-muted-foreground">Up to {MAX_BOARDS}. Labels go on all of them, and each is saved as its own session.</span>
        </div>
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
        {state.longRecording && state.moreBoards.length > 0 && <Callout tone="neutral">In a long recording each further board is written into its own dataset (“{state.datasetName} · {state.moreBoards[0].name}”).</Callout>}
        <Field label="Labels to press while recording (optional)" hint={`Separate with commas, up to 9. Keys 1–9 set the label for every sample from then on; 0 clears it. ${labelCount ? `${labelCount} label${labelCount === 1 ? "" : "s"}.` : ""}`}>
          <input className={hubInputClass} value={state.labels} onChange={(e) => patch({ labels: e.target.value })} placeholder="idle, wave, shake, tap" />
        </Field>
      </Panel>

      <details className="rounded-[10px] border border-border px-3 py-2">
        <summary className="cursor-pointer text-[12px] font-semibold">How the readings are read</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="What the board sends" hint="Automatic looks at the first lines: temp:23.4,hum:51 (Arduino Serial Plotter), a header then numbers, or JSON. Binary frames are described below.">
            <Segmented<SetupState["format"]> value={state.format} onChange={(format) => patch({ format })} size="sm" options={[{ value: "auto", label: "Automatic" }, { value: "plotter", label: "label:value" }, { value: "csv", label: "Columns" }, { value: "jsonl", label: "JSON" }, { value: "binary", label: "Binary" }]} />
          </Field>
          <Field label="Where the time comes from" hint="The board's own clock is the most accurate; the computer's clock has a few milliseconds of jitter over USB.">
            <Segmented<SetupState["time"]> value={state.time} onChange={(time) => patch({ time })} size="sm" options={[{ value: "auto", label: "Automatic" }, { value: "device", label: "Board's clock" }, { value: "rate", label: "Fixed rate" }, { value: "computer", label: "Computer" }]} />
          </Field>
          {state.format === "binary" && <FrameFields state={state} patch={patch} />}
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
        <HubButton variant="gradient" size="lg" busy={starting} disabled={starting || !!unsupported} onClick={start}>
          {asks ? (state.source === "bluetooth" ? "Choose the device and start" : "Choose the board and start") : "Start recording"}
        </HubButton>
        <span className="text-[11.5px] text-muted-foreground">Readings stay in this browser. Nothing is sent to DLWAY.</span>
      </div>
    </div>
  );
}
