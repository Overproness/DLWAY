"use client";

// What says which board to read, for one board: shown once for the first board and again for each further board read at the same time.
// A further board has to be chosen here, with its own click, because the browser shows its list of ports or devices only for a click
// and the Start button can open only one such list.

import { useState } from "react";
import { BAUD_RATES, chooseSerialPort, forgetKnownPort, listKnownPorts, serialSupport, type KnownPort } from "@/lib/dataHub/streaming/device";
import { BLE_PROFILES, bluetoothSupport, chooseBluetoothDevice, type BleProfile } from "@/lib/dataHub/streaming/ble";
import { SCENARIO_BY_ID, SIMULATOR_SCENARIOS, type SimulatorScenario } from "@/lib/dataHub/streaming/simulator";
import { bleSettingsOf, type BoardFields } from "@/lib/dataHub/streaming/setupModel";
import { Callout, HubButton, hubInputClass, hubSelectClass } from "@/components/studio/datahub/ui/hub";

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`flex flex-col gap-1 ${className ?? ""}`}>
      <span className="text-[11.5px] font-semibold text-foreground/90">{label}</span>
      {children}
      {hint && <span className="text-[11px] leading-snug text-muted-foreground">{hint}</span>}
    </label>
  );
}

const portValue = (key: string, index: number) => (key ? `${key}#${index}` : "");

export function BoardSourceFields({ board, patch, ports, onPorts, boardsOnly, further }: {
  board: BoardFields;
  patch: (next: Partial<BoardFields>) => void;
  /** The USB ports this browser already allows. */
  ports: KnownPort[];
  onPorts: (ports: KnownPort[]) => void;
  boardsOnly: boolean;
  /** A further board: its port or device must be chosen here. */
  further?: boolean;
}) {
  const [note, setNote] = useState<string | null>(null);
  const say = (error: unknown) => setNote(error instanceof Error ? error.message : String(error));

  if (board.source === "serial") {
    const unsupported = serialSupport();
    const several = (key: string) => ports.filter((p) => p.key === key).length > 1;
    return (
      <div className="flex flex-col gap-3">
        {unsupported && <Callout tone="warn">{unsupported}</Callout>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Baud rate" hint="Must match Serial.begin(…) in the sketch. 9600 and 115200 are the usual ones.">
            <select className={hubSelectClass} value={board.baudRate} onChange={(e) => patch({ baudRate: Number(e.target.value) })}>
              {BAUD_RATES.map((b) => <option key={b} value={b}>{b.toLocaleString()}</option>)}
            </select>
          </Field>
          <Field label="Board" hint={further ? "Choose it now: it is opened without asking when you start." : ports.length ? "Boards this browser already allows can be reopened without asking." : "The browser asks which board when you start."}>
            <div className="flex items-center gap-1.5">
              <select
                className={`${hubSelectClass} min-w-0 flex-1`}
                value={portValue(board.knownPort, board.knownPortIndex)}
                onChange={(e) => {
                  const [key, index] = e.target.value.split("#");
                  patch({ knownPort: key ?? "", knownPortIndex: Number(index ?? 0) });
                }}
              >
                <option value="">{further ? "No board chosen yet" : "Ask me which board"}</option>
                {ports.map((p) => <option key={`${p.key}#${p.index}`} value={portValue(p.key, p.index)}>{p.name} (USB {p.key}){several(p.key) ? ` · number ${p.index + 1}` : ""}</option>)}
              </select>
              {further && (
                <HubButton size="sm" disabled={!!unsupported} onClick={() => { setNote(null); void chooseSerialPort(boardsOnly).then(async (port) => { if (!port) return; onPorts(await listKnownPorts()); patch({ knownPort: port.key, knownPortIndex: port.index }); }).catch(say); }}>Choose board…</HubButton>
              )}
              {!further && board.knownPort && (
                <HubButton size="sm" onClick={() => void forgetKnownPort(board.knownPort).then(() => listKnownPorts()).then((list) => { onPorts(list); patch({ knownPort: "", knownPortIndex: 0 }); })} title="The browser will ask again next time">Forget</HubButton>
              )}
            </div>
          </Field>
        </div>
        {note && <Callout tone="danger">{note}</Callout>}
      </div>
    );
  }

  if (board.source === "bluetooth") {
    const unsupported = bluetoothSupport();
    const choose = () => {
      setNote(null);
      try {
        void chooseBluetoothDevice(bleSettingsOf(board)).then((found) => found && patch({ bleDeviceId: found.id, bleDeviceName: found.name })).catch(say);
      } catch (error) {
        say(error);
      }
    };
    return (
      <div className="flex flex-col gap-3">
        {unsupported && <Callout tone="warn">{unsupported}</Callout>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="How the board sends" hint={BLE_PROFILES.find((p) => p.id === board.bleProfile)?.hint}>
            <select className={hubSelectClass} value={board.bleProfile} onChange={(e) => patch({ bleProfile: e.target.value as BleProfile, bleDeviceId: "", bleDeviceName: "" })}>
              {BLE_PROFILES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </Field>
          <Field label="Name starts with (optional)" hint="Shortens the browser's list to your own board.">
            <input className={hubInputClass} value={board.bleName} onChange={(e) => patch({ bleName: e.target.value })} placeholder="ESP32" />
          </Field>
          {board.bleProfile === "custom" && (
            <>
              <Field label="Service UUID"><input className={hubInputClass} value={board.bleService} onChange={(e) => patch({ bleService: e.target.value, bleDeviceId: "", bleDeviceName: "" })} placeholder="180d, or the full UUID" /></Field>
              <Field label="Characteristic to read (optional)" hint="Left empty, the first one that can notify is used."><input className={hubInputClass} value={board.bleNotify} onChange={(e) => patch({ bleNotify: e.target.value })} /></Field>
              <Field label="Characteristic to write (optional)"><input className={hubInputClass} value={board.bleWrite} onChange={(e) => patch({ bleWrite: e.target.value })} /></Field>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <HubButton size="sm" disabled={!!unsupported} onClick={choose}>Choose device…</HubButton>
          <span className="text-[11.5px] text-muted-foreground">{board.bleDeviceId ? <>Chosen: <b>{board.bleDeviceName}</b></> : further ? "No device chosen yet" : "Or the browser asks when you start."}</span>
        </div>
        {note && <Callout tone="danger">{note}</Callout>}
        <p className="text-[11px] leading-snug text-muted-foreground">Bluetooth Low Energy only. A classic serial module (HC-05, HC-06) is paired in the computer&apos;s Bluetooth settings and then read as a <b>USB board</b>, because it appears as a serial port.</p>
      </div>
    );
  }

  if (board.source === "mqtt") {
    return (
      <div className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Broker address (WebSocket)" hint="wss://broker.example.com:8884/mqtt, or ws://localhost:9001 for a broker on this computer.">
            <input className={hubInputClass} value={board.mqttUrl} onChange={(e) => patch({ mqttUrl: e.target.value })} placeholder="wss://broker.example.com:8884/mqtt" />
          </Field>
          <Field label="Topic to listen to" hint="One message is one reading. + and # are allowed.">
            <input className={hubInputClass} value={board.mqttTopic} onChange={(e) => patch({ mqttTopic: e.target.value })} placeholder="sensors/board1" />
          </Field>
          <Field label="User name (if the broker asks)"><input className={hubInputClass} value={board.mqttUsername} onChange={(e) => patch({ mqttUsername: e.target.value })} autoComplete="off" /></Field>
          <Field label="Password" hint="Used for this connection and not saved."><input className={hubInputClass} type="password" value={board.mqttPassword} onChange={(e) => patch({ mqttPassword: e.target.value })} autoComplete="new-password" /></Field>
          <Field label="Topic to send answers to (optional)" hint="For running a model on the live signal."><input className={hubInputClass} value={board.mqttSendTopic} onChange={(e) => patch({ mqttSendTopic: e.target.value })} placeholder="sensors/board1/answer" /></Field>
        </div>
        <p className="text-[11px] leading-snug text-muted-foreground">Your browser talks to the broker directly. The broker must offer MQTT over WebSocket (Mosquitto: a listener with <code>protocol websockets</code>).</p>
      </div>
    );
  }

  if (board.source === "simulator") {
    return (
      <div className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="What it measures">
            <select className={hubSelectClass} value={board.scenario} onChange={(e) => { const id = e.target.value as SimulatorScenario; patch({ scenario: id, simulatorRateHz: SCENARIO_BY_ID[id].defaultRateHz }); }}>
              {SIMULATOR_SCENARIOS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </Field>
          <Field label="Samples per second"><input className={hubInputClass} type="number" min={1} max={2000} value={board.simulatorRateHz} onChange={(e) => patch({ simulatorRateHz: Number(e.target.value) })} /></Field>
        </div>
        <p className="text-[11.5px] leading-snug text-muted-foreground">{SCENARIO_BY_ID[board.scenario].description}</p>
        <label className="flex items-center gap-2 text-[11.5px]"><input type="checkbox" checked={board.simulatorClock} onChange={(e) => patch({ simulatorClock: e.target.checked })} /> Print a millisecond clock (ms:…) first on each line, as many sketches do</label>
      </div>
    );
  }

  return (
    <Field label="Address" hint="Use wss:// for a secure feed, or ws://localhost:8765 for a bridge running on this computer. The server must allow this site. Do not put passwords in the address.">
      <input className={hubInputClass} value={board.url} onChange={(e) => patch({ url: e.target.value })} placeholder="wss://example.com/readings" />
    </Field>
  );
}
