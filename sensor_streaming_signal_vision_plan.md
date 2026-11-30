# Sensors, signal processing and basic computer vision (for IoT projects)

**Status:** P1, P2, P3 and the pipeline step of P4 are built (25 November 2026), tested in Node against SciPy, OpenCV and a real Python, and **not yet clicked through in a browser** (see [§11](#11-progress)). The text above §11 is the plan as written and is left as it was, except where §11 says it moved.

**Written:** 25 November 2026.

**Asked for by:** Ma'am Nazia. A student with an IoT project should be able to plug a sensor in over USB, stream its readings into DLWAY, keep them as a dataset, and later process them with signal processing. The same student should also have basic computer vision tools: grayscale, blur, edge detection and thresholds.

**What it turns on:**

- A proper **Live device** source in Data Hub: Arduino, ESP32, Raspberry Pi Pico or micro:bit over USB, plus WebSocket, a built-in simulator and, later, Bluetooth LE and MQTT.
- A **recorder** that keeps going while the student moves around the Studio. It has a live plot and can label readings while they come in.
- **Signal processing** steps in PrepFlow and Pipelines: filters, FFT, spectrum, peaks and window features, with a hands-on **Signal Lab**.
- **Computer vision** steps: Sobel, Canny, Laplacian, thresholds, morphology and contours, with a hands-on **Image Lab** and a **camera** source.
- **Pipelines** that record from a device and then process what arrived, automatically.

**Standing instructions this plan follows:**

- DLWAY stays no-install and free. Everything runs in the browser.
- Data never passes through DLWAY's server. Device readings go from the USB port to the browser's own storage (OPFS and IndexedDB). No new server route is added in any phase.
- Anything not supported is shown disabled with the reason. It is never faked.
- Every new data step is an ordinary PrepFlow transform. Each one therefore works in PrepFlow, in Pipelines, for the Copilot and in the Python export, and its results are checked against the libraries students learn (SciPy and OpenCV).
- No new npm packages (see the install hazard noted for this repo) and no scripts from other sites (the trust plan's W3). The maths is written in TypeScript, which is small for these algorithms and can be tested in vitest.

**Navigation:** [Progress](#11-progress) · [Summary](#1-summary) · [Where we are](#2-where-we-are) · [How it works](#3-how-it-works) · [Workstreams](#4-workstreams) · [Order of work](#5-order-of-work) · [Testing](#6-testing) · [Risks](#7-risks) · [Decisions needed](#8-decisions-needed) · [Out of scope](#9-out-of-scope) · [Sources](#10-sources)

## 1. Summary

### 1.1 The student's path

1. **Connect.** In Data Hub → Add data → **Live device**, the student picks *USB serial*, chooses the board in the browser's own prompt and sets the baud rate. DLWAY recognises what the board prints and names the channels: `temp`, `humidity`, `ax ay az` and so on. This covers Arduino Serial Plotter lines (`temp:23.4,hum:51`), CSV with or without a header, JSON and plain numbers.
2. **Record.** A live plot (an oscilloscope view) shows every channel along with the real sample rate, timing jitter and any garbled lines. The student can press **1–9** or click a label button ("walking", "sitting") so every sample from then on carries that label. Recording keeps going if they open PrepFlow or the Model Builder, and a red **● Recording** chip in the Studio bar stops it from anywhere.
3. **Keep.** On stop, the recording becomes a dataset version. Each recording is a new *session* in the same dataset, so ten recordings become one training table with `session`, `t`, the channels and `label`.
4. **Process.** In PrepFlow, or hands-on in **Signal Lab**, the student resamples to a fixed rate, removes drift, filters (low-pass, band-pass, 50 Hz notch), looks at the spectrum, finds peaks and cuts the signal into windows with features (mean, RMS, dominant frequency…). Each step shows the equivalent SciPy code.
5. **Learn from it.** The window table trains a classical model or a Model Builder network. Later, the recorder can show live predictions and can send a result back to the board, for example to switch an LED on.
6. **Automate.** A pipeline records from the board for a fixed time, or picks up each new recording, runs the same steps, and updates a dataset, a model or a dashboard.

Images follow the same pattern. The student opens an image dataset or the **camera** (webcam or phone). In **Image Lab** they stack grayscale → Gaussian blur → Canny and move the sliders to see the edges change live. They can apply the stack to every image as a new dataset version, or send it to PrepFlow as steps. The edge maps or numeric features (edge density, object count) can then feed training.

### 1.2 Five things that decide the shape of the work

- **Build on what exists.** Data Hub already captures WebSocket, Web Serial and WebUSB streams, and Pipelines already has a *Capture WebSocket* step ([§2](#2-where-we-are)). That code is the base for this plan. Its limits are what this plan removes: the capture stops when the wizard closes, every 5 s it rewrites the whole capture as a new version, it stops at 50,000 records, and it understands only JSON.
- **The recorder lives at Studio level.** It does not live inside a wizard screen. It writes small append-only chunks and publishes them as a partitioned version (the partition manifests built on 23 November). Recording an hour no longer means rewriting the dataset 720 times.
- **Time is treated as data.** Signal processing needs a regular time axis. Each recording knows its time source (the device's clock, a declared sample rate or the computer's clock) and its measured rate and jitter, and the steps use them.
- **One implementation, many surfaces.** The algorithms live in `lib/signal/` and `lib/vision/`. PrepFlow transforms wrap them, and Pipelines, the Copilot, Signal Lab and Image Lab all call those same transforms. The labs are views onto the transforms, not a second engine.
- **Checked against SciPy and OpenCV.** Reference outputs are produced once from SciPy and OpenCV and committed as fixtures. The TypeScript must match them within stated tolerances, so a student's DLWAY result agrees with the Python they learn in class.

### 1.3 Order

**P0** spikes → **P1** record a sensor properly → **P2** process the signal → **P3** basic computer vision (it does not depend on P1–P2 and can run alongside them) → **P4** pipelines → **P5** close the loop and add more devices. See [§5](#5-order-of-work).

## 2. Where we are

| Area | Today | Code |
| --- | --- | --- |
| Live capture screen | Add data → *Live stream / device*. The student picks WebSocket, Serial/COM or USB, a format (JSON Lines or Text) and a dataset name. The screen shows a text preview and counts. **Closing the screen stops the capture** ("Closing this screen stops and saves the capture"). | [LiveCapture.tsx](components/studio/datahub/wizard/LiveCapture.tsx), [AddDataWizard.tsx](components/studio/datahub/AddDataWizard.tsx) |
| Transports | WebSocket: `wss://` or `ws://localhost`, with a 15 s connect timeout. Serial: `requestPort()` with no filter, `open({ baudRate })` only (8N1, no flow control), **read only**: nothing can be sent to the board, and the DTR/RTS lines can't be set. A port can't be reopened without a new prompt (`getPorts()` is not used). USB: bulk or interrupt IN transfers of UTF-8 text. | [transport.ts](lib/dataHub/streaming/transport.ts) |
| Records | Each line becomes `{ received_at (ISO text), transport, payload (the raw line), data.<field>… }`. Only JSON objects are split into fields, so a CSV line or an Arduino plotter line stays one text value. The raw `payload` is kept for every line, which roughly doubles the size. Limits: 20 MB, 50,000 records, 1 MB per line, 256 fields. | [records.ts](lib/dataHub/streaming/records.ts) |
| Saving | A checkpoint every 5 s builds a DataFrame from **all** rows so far and adds it as a **new full version**. A 10-minute capture therefore makes about 120 versions, each larger than the last (quadratic work). | [saveCapture.ts](lib/dataHub/streaming/saveCapture.ts) |
| Pipelines | `data.captureWebSocket`: WebSocket only, 1–600 s, at most 50,000 records, saved as a version with `completeness: "unknown"`. *New rows* (an incremental read with a watermark) and the *dataset gets a new version* trigger already exist, so "process what's new" is mostly wiring. Pipelines run only while a Studio tab is open. | [captureWebSocketAdapter.ts](lib/pipelines/adapters/captureWebSocketAdapter.ts), [newRowsAdapter.ts](lib/pipelines/adapters/newRowsAdapter.ts), [types.ts](lib/pipelines/types.ts) (`PipelineTriggerConfig`) |
| Big tables | Partition manifests: a version can be a list of Parquet partitions that reuses the blobs of the previous version. JavaScript frames in pipelines stop at `ML_MAX_ROWS = 200_000`. An hour at 100 Hz is 360,000 rows. | [partitions/manifest.ts](lib/dataHub/partitions/manifest.ts), [loadVersionFrame.ts](lib/pipelines/assets/loadVersionFrame.ts) |
| Browser permissions | `Permissions-Policy: camera=(self), microphone=(self), serial=(self), usb=(self)`; no `bluetooth`. The CSP allows `wss:` anywhere, plus `ws://` and `http://` on localhost only. | [next.config.ts](next.config.ts), [proxy.ts](proxy.ts) |
| Signal processing | Time-series steps: resample to a period, difference, autocorrelation, STL decomposition, change points, rolling window, lag/lead. Audio steps: mel spectrogram and waveform resample. **Missing:** FFT, digital filters, spectrum and PSD, peak finding, smoothing, envelopes and windowed feature extraction. The mel spectrogram uses a naive O(n²) DFT ("real code would use FFT"). | [timeSeriesTools.ts](lib/ml/preprocessing/transforms/analysis/timeSeriesTools.ts), [timeSeries.ts](lib/ml/timeSeries.ts), [melSpectrogram.ts](lib/ml/preprocessing/transforms/audio/melSpectrogram.ts) |
| Imaging | Resize, normalise, augment and blur check. The blur check is the only convolution in the codebase: a 3×3 Laplacian variance in plain JS. Decoding and encoding go through `OffscreenCanvas` and the media store. PrepFlow shows before/after media for a step. Image datasets are `manifest` datasets with a `media_ref` column. | [transforms/imaging/](lib/ml/preprocessing/transforms/imaging), [imageIO.ts](lib/ml/preprocessing/transforms/imaging/imageIO.ts), [MediaExamples.tsx](components/studio/PrepFlowPanel/canvas/MediaExamples.tsx) |
| Camera | Only in Deployment (taking a photo for a model's preview). Data Hub has no camera source. | [CaptureDialog.tsx](components/studio/deployment/CaptureDialog.tsx), [capture.ts](lib/deploy/runtime/capture.ts) |
| Python export | PrepFlow writes a Python script, and SciPy is already a core requirement. Image steps are marked unsupported on a *hosted* kernel because their files live in the browser. OpenCV is not in the requirements. | [pythonCodeGenerator.ts](lib/ml/preprocessing/pythonCodeGenerator.ts) |
| Model Builder | Has Conv1D, LSTM and GRU layers. **Unverified:** whether a table of windows can feed a sequence input. P0 checks this. | [layerRegistry.ts](components/studio/builder/layerRegistry.ts) |
| Background work | A jobs system (`jobStore`, `liveWork`) with a jobs tray. A long recording can appear there. | [lib/jobs/](lib/jobs) |
| Docs | A user page for stream capture. | [docs/stream-capture.md](docs/stream-capture.md) |

## 3. How it works

### 3.1 Ways to connect a device

| Route | Works in | Typical boards | Phase |
| --- | --- | --- | --- |
| **USB serial** (Web Serial) | Chrome, Edge and Opera on desktop (since Chrome 89); **Firefox desktop since 151** (May 2026). Not Safari, not Chrome on Android. | Arduino Uno/Nano/Mega, ESP32/ESP8266 (CP210x or CH340 bridge), Pico (USB CDC), micro:bit, STM32 boards | P1 (upgrade of what exists) |
| **Simulator** | Everywhere | None. Sine with noise, a three-axis accelerometer doing "gestures", an ECG-like trace, a slow temperature drift. All are labelled, so students without a board can learn and tests have a source. | P1 |
| **WebSocket** | Everywhere | ESP32 on Wi-Fi through a `wss://` server, or a bridge on `ws://localhost` | Exists; gains the new parsers in P1 |
| **Raw USB** (WebUSB) | Chrome and Edge | Boards that are not serial devices | Exists; kept as it is |
| **Camera** (getUserMedia) | All modern browsers | Webcam, phone camera | P3 |
| **Bluetooth LE** (Web Bluetooth, GATT notifications) | Chrome and Edge only | ESP32, Nano 33 BLE, micro:bit, BLE sensor tags | P5 |
| **MQTT over WebSocket** | Everywhere | Classes that already run a broker (Mosquitto, HiveMQ) with a `wss://` listener | P5 |
| **ESP32-CAM / any `http://` device on the local network** | **Not possible directly.** An HTTPS page may not load plain-HTTP addresses on the network (mixed content), and the CSP allows plain HTTP only to localhost. | Shown disabled, with the bridge as the way round | Bridge in P5 |

**The bridge.** A short optional Python script (`pyserial` + `websockets`, about 60 lines, in the docs) runs on the student's computer. It reads a serial port, BLE, MQTT or an ESP32-CAM and serves the data on `ws://localhost:8765`, which the WebSocket route already reads. It is optional, needs Python installed and is not needed for USB serial. DLWAY doesn't host it ([D7](#8-decisions-needed)).

### 3.2 Serial details (W1)

- **Port options:** baud rate (presets 9600 … 921600, plus custom), data bits, parity, stop bits, flow control and buffer size. These are the Web Serial `open()` options.
- **Remembered ports:** `navigator.serial.getPorts()` lists the ports this browser already allowed, shown by USB vendor and product id (`port.getInfo()`) with friendly names for common bridges (CH340, CP2102, FTDI, ATmega16U2, Pico). The student can reconnect without a new prompt or **Forget** a port (`port.forget()`). Pipelines rely on this ([§3.10](#310-pipelines-w9)).
- **Filters in the prompt:** optional "Show only Arduino/ESP32-type boards" through `requestPort({ filters })`.
- **Writing to the board:** a send box, plus "send on connect" (for example `START\n` or `RATE 100\n`), line ending choice and `setSignals({ dataTerminalReady, requestToSend })`. These cover the many sketches that wait for a command and the "reset the board" button.
- **Boot noise:** many boards reset when the port opens and print boot text. An option skips the first N lines or seconds (default 1 s), and the parser ignores lines until the format settles.
- **Errors that students hit:** "port already in use" is shown as "Close the Arduino IDE's Serial Monitor or any other program using this port". Unplugging is shown as "Board disconnected: the recording was kept". Garbage characters are shown as "Wrong baud rate? Check `Serial.begin(...)` in the sketch". The `disconnect` event is used so a pulled cable is noticed at once.

### 3.3 Line formats (W2)

The parser looks at the first ~20 complete lines, picks a format and shows its guess, which the student can change:

| Format | Example line | Result |
| --- | --- | --- |
| Arduino Serial Plotter | `temp:23.4,hum:51.2` or `ax:0.01 ay:-0.98 az:0.12` | Channels named from the labels. Space, tab and comma separators are accepted, as the Arduino protocol documents. Unlabelled values are named `value1`, `value2`… |
| CSV | header `t,ax,ay,az` then `1203,0.01,-0.98,0.12` | Channels named from the header, or from names the student types |
| JSON Lines | `{"t":1203,"temp":23.4}` | As today: fields become channels; nested values stay JSON text |
| Numbers | `512` or `512 498 77` | `value1…n` |
| Text | anything | One `text` column, as today |
| Binary frames | sync bytes, then a packed struct such as `<Ihhh`, then an optional checksum | P5, for high rates (audio-rate ADC). The struct is typed in a small form. |

Numbers are stored as `float64`. A line whose channel count or types don't match is **counted and kept** (raw line, `parse_error = true`) and never silently dropped. The raw `payload` column is kept only for those lines, not for every line ([D4](#8-decisions-needed)).

### 3.4 Time, sample rate and the recording's columns (W2)

Signal steps need to know when each sample was taken. Every recording stores its **time source**:

1. **Device clock.** One channel is the board's own `millis()` or `micros()`, picked by name (`t`, `time`, `ms`, `millis`, `micros`) or by the student. This is the most accurate source, and wraparound of `millis()` is handled.
2. **Declared rate.** "The board samples at 100 Hz", so `t = seq / 100`. This is right for a well-written sketch with `delay()` or timer loops.
3. **Computer clock.** `t` is the time the line arrived. USB delivers lines in bursts, so this source has jitter of several milliseconds. The recorder **shows the measured jitter** and warns when it is large compared with the sample interval.

The recorder measures and shows the **effective sample rate**, the **jitter** (spread of the intervals), **gaps** (an interval over 5× the median) and **garbled lines**. It saves them with the version (`sampleRateHz`, `timeSource`, per-channel `unit` and `scale`), and the signal steps read them as defaults.

Columns of a sensor recording, in order:

| Column | Type | Notes |
| --- | --- | --- |
| `session` | string | One id per recording, such as `2026-11-25 14:03 · Arduino Uno`. Every signal step works **per session**, so a filter never runs across two recordings. |
| `seq` | int64 | Sample number within the session |
| `t` | float64 | Seconds from the start of the session, the analysis axis |
| `received_at` | datetime | Computer clock, always kept |
| *channels…* | float64 | `temp`, `ax`, … |
| `label` | string | Set by the live label buttons, or empty |
| `marker` | string | Set by the marker key (space), or empty |
| `parse_error`, `payload` | boolean, string | Only on lines that didn't parse |

### 3.5 The recorder and storage (W3)

**A Studio-level service, not a wizard screen.** `lib/dataHub/streaming/recorder.ts` holds the active recordings in a small zustand store. The Studio shell mounts it once, so recording continues while the student switches modules. The wizard only connects and configures, then hands over. A recording appears:

- as a red **● Recording · 3 channels · 12,340 samples · 1:42** chip in the Studio top bar, which opens the recorder screen and has a Stop button;
- as a live job in the jobs tray (`lib/jobs`), so it shows with everything else that is running;
- as a **Recorder** screen in Data Hub (a full-bleed layer like the other Data Hub screens), with the live view ([§3.6](#36-live-view-and-labelling-w4)).

**Reading and parsing.** `requestPort()` must be called from the page on a click. Web Serial is also exposed in dedicated workers, so after permission is given a worker can reopen the same port with `getPorts()` and read it there, away from UI work. P0 checks this in Chrome and Firefox. Firefox's worker currently fires no connect/disconnect events, so the page keeps listening for those. If the spike fails, reading stays on the page and parsing and chunking move to the worker.

**Memory and disk.**

- A **ring buffer** per channel (`Float32Array`, the last 5 minutes) feeds the live view.
- A **chunk buffer** is written to OPFS as a small Parquet file every ~2 s or 5,000 rows, whichever comes first. These staging chunks make the recording crash-safe.
- On **Stop**, the chunks become one **dataset version** as a partition manifest (chunk partitions, `partitionColumn: null`). Earlier sessions' partitions are reused by hash, so nothing is copied.
- **Publish while recording** (off by default, [D2](#8-decisions-needed)) makes a snapshot version every N minutes (1–60). That is only needed when a pipeline should react during a long recording. Snapshots reuse every earlier chunk, so each costs only its new chunk.
- **Recovery:** if the tab closes or the laptop sleeps mid-recording, the staged chunks are found the next time the project opens. A notice offers "Recover recording from 14:03 (12 min, 36,000 samples)".
- `navigator.storage.persist()` is requested before the first long recording, so the browser won't evict it.

**Where recordings go** ([D3](#8-decisions-needed)): by default each recording is appended as a new `session` to the chosen dataset, as a new version, and earlier sessions stay. The student can choose "new dataset" instead.

**Limits.** The fixed 50,000-record cap is replaced by limits that follow the device's storage. There is a warning at 80% of the storage estimate and a hard stop at 5,000,000 rows or 500 MB per recording, whichever comes first. Two things are stated in the screen: the tab must stay open (a background tab keeps reading, because flushing is driven by data, not timers), and a sleeping laptop suspends USB.

**Several boards at once** (P5): one recorder per port. Their sessions share the computer clock, so they can be aligned later (resample, then join on `t`).

### 3.6 Live view and labelling (W4)

- **Scope:** a canvas line plot per channel or overlaid. Time window 5 s to 5 min, pause and scroll back, auto or fixed scale, cursor readout, and per-channel min, max, mean and last value. Above it sit the rate, jitter, gaps and garbled-line counters from [§3.4](#34-time-sample-rate-and-the-recordings-columns-w2).
- **Smooth at speed:** drawn at most 30 times a second with `requestAnimationFrame`. Each channel is reduced to min/max per pixel column before drawing, so 1 kHz × 8 channels stays smooth on a lab PC. Plain canvas is used, not the charting libraries, which are too slow at this rate.
- **Live labels:** the student defines labels (for example "idle", "wave", "punch"). Keys **1–9** or the buttons set the label for every sample from that moment, and **0** clears it. A coloured band on the plot shows the labelled stretches. This is what turns a recording into a training set for gesture or activity recognition.
- **Markers:** **space** drops a marker ("door opened") into the `marker` column.
- **Live derived views (P2):** a filtered trace over the raw one (the student's chosen filter, run on the ring buffer), a live spectrum (FFT of the last N samples) and a spectrogram waterfall.

### 3.7 Signal processing (W5, W6)

**The library:** `lib/signal/`, pure functions on `Float64Array`, no DOM, all tested in vitest.

| File | What | SciPy / NumPy reference |
| --- | --- | --- |
| `fft.ts` | Real and complex FFT: radix-2, plus Bluestein for any length | `numpy.fft.rfft`, `fft` |
| `windows.ts` | Hann, Hamming, Blackman, rectangular | `scipy.signal.get_window` |
| `iir.ts` | Butterworth design (low, high, band-pass, band-stop; order 1–8) as second-order sections through the bilinear transform with pre-warping; `sosfilt` with initial state; `sosfiltfilt` with odd padding as SciPy does; `iirnotch`; frequency response | `butter(output="sos")`, `sosfilt`, `sosfiltfilt`, `iirnotch`, `sosfreqz` |
| `smooth.ts` | Moving average, median filter, Savitzky–Golay, Hampel spike removal | `medfilt`, `savgol_filter` |
| `spectral.ts` | Magnitude and power spectrum, Welch PSD, STFT and spectrogram | `welch`, `stft`, `spectrogram` |
| `peaks.ts` | Peaks by height, distance, prominence and width | `find_peaks`, `peak_prominences`, `peak_widths` |
| `envelope.ts` | Hilbert envelope, RMS envelope | `hilbert` |
| `resample.ts` | Irregular → regular grid (linear), polyphase resample with anti-alias filter, detrend | `numpy.interp`, `resample_poly`, `detrend` |
| `features.ts` | Window statistics and spectral features ([below](#window-features)) | NumPy/SciPy equivalents |

**The steps:** PrepFlow transforms in a new `signal` category, in `lib/ml/preprocessing/transforms/signal/`. Each one reads `sampleRateHz` and `session` from the recording by default and runs **per session**, breaking at gaps. Each has a Python branch in the export.

| Step | Main settings | Output |
| --- | --- | --- |
| Resample to a fixed rate | target Hz, method (linear / polyphase), time column | Rows on a regular grid |
| Remove drift (detrend) | constant / linear | Channels replaced or `_detrended` columns |
| Calibrate | gain and offset per channel, or two-point calibration, unit | Scaled channels and their unit |
| Low / high / band-pass / band-stop filter | cutoff(s) Hz, order, zero-phase (default) or causal | Filtered channels; the step's panel shows the frequency response |
| Notch (mains hum) | 50 Hz (Pakistan and most countries) or 60 Hz, quality factor | Filtered channels |
| Smooth | moving average / median / Savitzky–Golay, window | Smoothed channels |
| Remove spikes | Hampel window and threshold | Cleaned channels plus a `_spike` flag |
| Vector magnitude | channels (for example ax, ay, az) | `magnitude` |
| Spectrum (FFT) | window, size, one-sided, dB | A new table: `session, channel, frequency_hz, magnitude` |
| Power spectral density (Welch) | segment length, overlap | Same shape as the spectrum |
| Spectrogram | frame and hop length | Table (`time, frequency, power`) or an image column |
| Find peaks | height, distance (s), prominence, width | `_peak` flag column, or a table of peaks |
| Envelope | Hilbert / RMS window | `_envelope` columns |
| **Window features** | window and hop length (s), features, label rule (majority / last / drop mixed windows) | One row per window: `session, window_start, window_end, label, <channel>_<feature>…` |

<a id="window-features"></a>**Window features** connect sensor data to machine learning. The time features are mean, std, min, max, range, RMS, median, IQR, skewness, kurtosis, zero-crossing rate, mean absolute change, slope and peak count. The frequency features are dominant frequency, spectral centroid, spectral entropy and power in bands the student lists (for example 0.5–3 Hz, 3–8 Hz). The table it makes goes straight into *Train classical* or the Model Builder. Whether raw windows (window × channels) can feed Conv1D/LSTM depends on the P0 check. If the Builder has no sequence input from a table, that becomes its own item in P5.

**The mel spectrogram** moves onto the shared FFT, so it stops being O(n²).

**Size.** In PrepFlow these steps work on the whole table. In a pipeline, a recording bigger than the 200,000-row frame limit is handled by a dedicated *Process signals* step. It reads each session's channels as typed arrays straight from DuckDB rather than as row objects, runs the same `lib/signal` functions and writes partitions ([§3.10](#310-pipelines-w9)). Causal filters carry their state from chunk to chunk. Zero-phase filters need the whole session, so a session longer than 10 million samples asks for causal filtering. This is stated in the form, never done quietly.

**Signal Lab** (a Data Hub screen, opened from a sensor dataset or from the recorder):

- A time plot with zoom and pan (decimated) and the processed trace over the raw one.
- A spectrum or Welch view of the visible range, a spectrogram and peak markers.
- A **filter designer**: type, order and cutoffs, with the frequency response drawn live. This is a strong teaching tool.
- Statistics of the visible range, and the **equivalent SciPy code** for what is on screen.
- **Add to PrepFlow** creates exactly these steps in a PrepFlow flow for the dataset. The lab keeps no separate state.

### 3.8 Basic computer vision (W7, W8)

**The library:** `lib/vision/`, pure TypeScript on `{ width, height, channels, data: Uint8ClampedArray | Float32Array }`, tested in vitest on fixtures.

| Group | Operations | OpenCV reference |
| --- | --- | --- |
| Colour | Grayscale; RGB↔HSV; split channels; brightness, contrast and gamma | `cvtColor`, `convertScaleAbs` |
| Blur and sharpen | Box, Gaussian (OpenCV's kernel-from-sigma rule), median, unsharp mask; bilateral in P5 | `blur`, `GaussianBlur`, `medianBlur` |
| **Edges** | Sobel (dx, dy, magnitude; kernel 3/5), Scharr, Prewitt, Laplacian, **Canny** (Gaussian → Sobel → non-maximum suppression → double threshold → hysteresis; L1 or L2 gradient; "auto" thresholds at 0.66× and 1.33× the median) | `Sobel`, `Scharr`, `Laplacian`, `Canny` |
| Thresholds | Fixed, **Otsu**, adaptive mean and Gaussian (block size, C), inverted | `threshold`, `adaptiveThreshold` |
| Morphology | Erode, dilate, open, close, gradient, top-hat; kernel rectangle, ellipse or cross; size; iterations | `erode`, `dilate`, `morphologyEx`, `getStructuringElement` |
| Histogram | Histogram, equalisation; CLAHE in P5 | `calcHist`, `equalizeHist` |
| Shapes | Connected components and contours: object count, areas, bounding boxes, drawn as an overlay | `connectedComponentsWithStats`, `findContours` |
| Colour mask | HSV range → mask plus pixel fraction (for example "how much of the leaf is green") | `inRange` |
| Later (P5) | Hough lines and circles, HOG, LBP | `HoughLinesP`, `HoughCircles`, skimage `hog` |

**The steps:** they extend the `imaging` category. Each can **replace the image column, add a new image column** (stored as PNG through the existing `storeBlob`), **or add numeric features**: edge density (the share of edge pixels), mean intensity, histogram bins, object count, largest area, mask fraction. The numeric features let a classical model learn from images without a neural network, which suits a first course. The steps run in the preprocessing worker (`workerRequired`), and PrepFlow's before/after media panel shows the result per image with no new UI.

**Speed target:** Canny on 640×480 in under 40 ms in a worker on this laptop, fast enough for a live camera preview at 15–25 frames per second. If plain TypeScript misses that, the separable convolutions move to WebGL. The output is checked against the same fixtures.

**Python export:** `cv2` calls. `opencv-python-headless` is added to the requirements only when an image step is used ([D5](#8-decisions-needed)). The hosted-kernel limit stays: browser-stored images can't be read by a remote kernel.

**Image Lab** (a Data Hub screen):

- **Source:** an image from an image dataset, or the **camera**.
- **Operation stack:** add, reorder and switch off operations, each with sliders. The result redraws live in a worker.
- **Views:** side by side, split slider, or overlay (edges drawn on the original); a histogram; a pixel inspector.
- **Equivalent OpenCV code** for the stack, using the same generator as the Python export.
- **Apply to all images** creates a new dataset version (as a job). **Add to PrepFlow** creates the same steps in a flow.

**Camera source** (Add data → *Camera*): pick a camera; live preview with the chosen Image Lab stack drawn over it (edges live, the classic classroom demo); capture one frame, a burst, or one every N seconds; label buttons as in the recorder. The result is a `manifest` image dataset (`media_ref`, `captured_at`, `label`), the same shape the picture-head training and "Make a table for training" already read.

### 3.9 Where the new code lives

| Path | What |
| --- | --- |
| `lib/dataHub/streaming/` | `transport.ts` (extended), `parsers/` (plotter, csv, json, numbers, binary), `timebase.ts`, `recorder.ts` + `recorderStore.ts`, `chunkWriter.ts`, `recovery.ts`, `simulator.ts`, `worker.ts` |
| `lib/signal/` | [§3.7](#37-signal-processing-w5-w6) library |
| `lib/vision/` | [§3.8](#38-basic-computer-vision-w7-w8) library |
| `lib/ml/preprocessing/transforms/signal/` | Signal steps; new `TransformCategory` `"signal"` plus its colour in [categoryColors.ts](components/studio/PrepFlowPanel/categoryColors.ts) and its home in `surfaces.ts` |
| `lib/ml/preprocessing/transforms/imaging/` | New vision steps beside the existing ones |
| `components/studio/datahub/recorder/` | Recorder screen, scope canvas, label bar, top-bar chip |
| `components/studio/datahub/signalLab/`, `imageLab/` | The two labs |
| `components/studio/datahub/wizard/LiveCapture.tsx` | Becomes the connect-and-configure step that hands over to the recorder; `wizard/CameraSource.tsx` is new |
| `lib/pipelines/adapters/captureDeviceAdapter.ts`, `processSignalsAdapter.ts` | Pipeline steps ([§3.10](#310-pipelines-w9)) |
| `scripts/build-signal-fixtures.py`, `scripts/build-vision-fixtures.py` | Make the reference outputs (run by hand, outputs committed) |
| `public/examples/sketches/` | Arduino, ESP32, Pico (MicroPython) and micro:bit example programs, plus the optional bridge script |

**Design:** there are no artboards for these screens in [design/DataHub Design.dc.html](design/DataHub%20Design.dc.html). The Recorder, Signal Lab, Image Lab and Camera artboards are drawn there before their UI is built, on the shared `ui/hub.tsx` primitives.

### 3.10 Pipelines (W9)

- **Capture from device** (`data.captureDevice`, replacing *Capture WebSocket* while still reading its old configs) works with serial, raw USB, WebSocket and the simulator, and in P5 with MQTT. The settings are the parser, time source, duration (1 s – 6 h), record cap and output (append a session, or a new version). A pipeline **can only reopen a port this browser already allowed**. The step form has *Choose port…* for the first permission and stores the port's USB vendor and product id, which `getPorts()` matches at run time. A missing board fails the step with "Plug in the board (USB 1A86:7523) or choose another port". If the recorder is holding the port, the step says so and does not fight for it.
- **React to new recordings:** a dataset trigger on the sensor dataset, then *New rows* (only the new session), then a PrepFlow flow (filter → window features), then *Batch predict* or *Save* or *Refresh dashboard*. All of this exists apart from the signal steps. It works with *Publish while recording* for long recordings.
- **Process signals** (`signal.process`): the large-recording path from [§3.7](#37-signal-processing-w5-w6), for recordings over the 200,000-row frame limit.
- **Template:** "Sensor recording → features → model" in the pipeline templates.
- **Limits, stated in the step:** runs only while a Studio tab is open; schedules are best-effort (as for every pipeline today); the camera can't be opened by a pipeline in a hidden tab.

### 3.11 Closing the loop (W10, P5)

- **Live predictions:** in the recorder, *Predict live* picks a trained model and its PrepFlow flow, runs the window features on the sliding window at every hop and shows the predicted label and its confidence. It uses the existing classical scoring and TF.js runtimes.
- **Send back to the board:** an optional rule such as "when the prediction is `wave`, send `LED ON\n`" closes the IoT loop. It uses the serial writing from [§3.2](#32-serial-details-w1).

### 3.12 Privacy and safety

- No server route. Device data stays in this browser's storage, as every dataset does.
- The hardware prompt appears only on a click. Remembered ports are listed and can be forgotten.
- `bluetooth=(self)` is added to the Permissions-Policy only when Bluetooth LE ships (P5).
- Usage analytics (see [admin_analytics_plan.md](admin_analytics_plan.md)) may count "a device was connected (transport)" and "a recording was saved". It never records port names, device ids or values.

## 4. Workstreams

| # | Workstream | Contents | Size |
| --- | --- | --- | --- |
| W1 | Transport upgrade | Serial options, `getPorts()` reuse and forget, filters, writing and signals, disconnect events, readable error messages, simulator transport | M |
| W2 | Parsers and time | Plotter, CSV, JSON and number parsers with auto-detection; time source; rate, jitter and gap measurement; channel metadata; no raw payload on good lines | M |
| W3 | Recorder and storage | Studio-level service and store, worker reading (if P0 passes), ring buffer, OPFS chunk writer, partitioned versions on stop and snapshot, recovery, quota and persist, jobs tray and top-bar chip | L |
| W4 | Live view and labels | Canvas scope with decimation, counters, label bar and keys, markers; filtered and spectrum views in P2 | M |
| W5 | Signal library | `lib/signal/*`, SciPy fixtures, tolerances | L |
| W6 | Signal steps and Signal Lab | 14 steps, Python branches, `signal` category, Signal Lab with filter designer and code view | L |
| W7 | Vision library | `lib/vision/*`, OpenCV fixtures | M |
| W8 | Vision steps, Image Lab, camera | Steps with image or feature output, Python `cv2` branches, Image Lab, camera source | L |
| W9 | Pipelines | Capture from device, Process signals, template, trigger wiring, Copilot operation entries | M |
| W10 | Close the loop | Live predictions, send-back rules | M |
| W11 | Docs and teaching | Rewrite [docs/stream-capture.md](docs/stream-capture.md); a site tutorial "Record a gesture with an Arduino and train a model"; an edge-detection tutorial; example sketches; troubleshooting (drivers, busy port, baud rate); search catalog entries (the `check:search-catalog` prebuild); Copilot entries in [operation-capabilities.ts](lib/ai/agent/operation-capabilities.ts) | M |

Sizes are rough, for one developer: S ≤ 2 days, M 3–5 days, L 1–2 weeks.

## 5. Order of work

| Phase | What ships | Workstreams | Done when |
| --- | --- | --- | --- |
| **P0 spikes** (2–3 days) | Answers, not features: (1) can a dedicated worker reopen and read a granted serial port in Chrome and in Firefox 151+; (2) OPFS chunk writing at 1 kHz × 8 channels for 30 min with no dropped lines; (3) a partition manifest that grows by one chunk per snapshot, read back by DuckDB, Profile and PrepFlow; (4) can a window table feed a Conv1D/LSTM input in the Model Builder; (5) PrepFlow time for a 200,000-row numeric frame through a filter step; (6) the fixture method (SciPy and OpenCV versions pinned, tolerances agreed) | – | Findings written into this file's progress section, and the design adjusted where a spike failed |
| **P1 record a sensor properly** | Connect any USB serial board, auto-detected formats, simulator, recorder that survives module switches, live plot, labels and markers, chunked storage, recovery, sessions appended to one dataset, example sketches | W1, W2, W3, W4 (no derived views), W11 (sketches and docs) | A student can record 30 min from an Arduino at 100 Hz with labels, close the tab half way, recover it, and open the result in Profile and PrepFlow |
| **P2 process the signal** | `lib/signal`, the 14 signal steps, the Python export, derived live views, Signal Lab | W5, W6, W4 (derived views) | The accelerometer gesture demo goes end to end: record → filter → window features → *Train classical* → accuracy shown. SciPy fixtures pass. |
| **P3 basic computer vision** | `lib/vision`, the vision steps, Image Lab, camera source, `cv2` export | W7, W8 | Live Canny on the webcam at ≥15 fps on this laptop; "Apply to all images" makes an edge-map dataset; OpenCV fixtures pass |
| **P4 pipelines** | Capture from device, Process signals, template, Copilot entries | W9 | A scheduled pipeline records 60 s from a remembered port, processes it and refreshes a dashboard with no clicks |
| **P5 close the loop and more devices** | Live predictions, send-back, Bluetooth LE, MQTT, binary frames, several boards at once, ESP32-CAM through the bridge, Hough, CLAHE, HOG, LBP, sequence input to the Builder if P0 showed it is missing | W10 and extensions | Each item checked on real hardware |

P3 depends on neither P1 nor P2 and can be built at the same time by a second person, or first if the course needs computer vision before sensors ([D1](#8-decisions-needed)).

## 6. Testing

- **Unit (vitest):** every parser on the Arduino protocol's own examples, CSV with and without a header, lines split across chunks, CRLF, boot noise and wrong-baud garbage; `millis()` wraparound; rate, jitter and gap estimates; the ring buffer and decimation; chunk writer and recovery against fake OPFS and IndexedDB (`fake-indexeddb` is already a dev dependency).
- **Reference fixtures:** `scripts/build-signal-fixtures.py` (NumPy/SciPy) and `scripts/build-vision-fixtures.py` (OpenCV, with five small test images: shapes, text, a face-free street scene, noise, a gradient). They are run once with pinned versions and their JSON/PNG outputs are committed. Tolerances: FFT relative 1e-9; filters 1e-6; Canny ≥ 99% pixel agreement (border handling and rounding differ slightly, and the differences are documented); thresholds and morphology exact.
- **Integration (Node, real DuckDB-WASM through the existing helper):** simulator → recorder → chunks → partitioned version → PrepFlow (filter, window features) → *Train classical*. Also *Capture from device* (simulator) → *New rows* → *Process signals*.
- **Browser smoke:** a headless browser can't choose a real port, so the smoke injects a fake `navigator.serial` that streams a scripted byte sequence (bursts, partial lines, a disconnect). It uses the simulator for the recorder, Signal Lab and pipeline paths, and a fake camera stream (Chromium's `--use-fake-device-for-media-stream`) for Image Lab. Studio smokes need the signed-in QA browser started by the user, because the Studio's sign-in check is never bypassed.
- **Real hardware (manual, [D8](#8-decisions-needed)):** Arduino Uno (ATmega16U2) and a CH340 clone, ESP32 (CP2102), Raspberry Pi Pico (USB CDC), micro:bit; 9600, 115200 and 921600 baud; Chrome, Edge and Firefox on Windows; unplug mid-recording; laptop sleep; a one-hour recording at 1 kHz × 3 channels.
- **Performance budgets:** recorder with no dropped lines at 1 kHz × 8 channels; Studio stays responsive (no long tasks over 50 ms from the recorder); Canny 640×480 < 40 ms; FFT of 1,048,576 points < 200 ms in a worker.

## 7. Risks

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Browser support | Students on Safari, iPads or Android phones can't use USB serial | Say so clearly on the Live device card; WebSocket and the bridge as alternatives; Chrome, Edge and Firefox desktop cover lab PCs |
| Driver problems (CH340 clones on Windows) | The board never appears in the prompt, the most common student problem | Troubleshooting page with driver links; detect "no ports" and link to it |
| Port held by the Arduino IDE | Opening fails | A specific message: close the Serial Monitor |
| Timing from the computer clock is jittery | Wrong spectra, wrong filters | Device-clock and declared-rate options; jitter shown and warned about |
| Browser storage evicted or full | Lost recordings | `persist()`, quota warnings, recovery, *Download* as before |
| Slow lab PCs | Dropped lines or a laggy UI | Worker reading, decimated drawing, measured budgets in tests |
| Small differences from SciPy or OpenCV | Student results don't match class notebooks | Fixtures with stated tolerances; differences written in each step's help |
| Scope creep into a full OpenCV | The plan never ends | The fixed list in [§3.8](#38-basic-computer-vision-w7-w8); more only by request |
| A busy uncommitted tree and other agents editing | Merge pain | Keep the work in its own folders; commit per phase |

## 8. Decisions needed

| # | Question | Recommendation |
| --- | --- | --- |
| **D1** | Order: sensors first (P1 → P2) or computer vision first (P3)? | P1 → P2, with P3 alongside if someone is free. Ask Ma'am Nazia which the course meets first. |
| **D2** | While recording: one version at stop only, or snapshots every N minutes? | At stop only by default. Snapshots switch on per recording, or when a pipeline watches the dataset. |
| **D3** | Each recording appended as a session to one dataset, or a new dataset each time? | Append as a session (one training table), with "new dataset" as a choice |
| **D4** | Keep the raw line for every sample? | Only for lines that didn't parse |
| **D5** | Python export for image steps: OpenCV (`cv2`) or scikit-image? | OpenCV: it is what courses teach |
| **D6** | Which boards, sensors, sample rates and connections do the students use (USB only, or Wi-Fi/BLE/MQTT too)? | Ask Ma'am Nazia. The answer decides whether Bluetooth LE and MQTT move up from P5. |
| **D7** | Ship the optional Python bridge script for Wi-Fi, BLE and ESP32-CAM devices? | Yes, as a documented optional extra; DLWAY itself stays no-install |
| **D8** | Who does the real-hardware test pass, and on which boards? | The user or the lab, with the boards listed in [§6](#6-testing) |

## 9. Out of scope

- Flashing firmware to boards (an esptool-style uploader).
- Exporting models to run on the microcontroller itself (TensorFlow Lite Micro).
- A DLWAY-hosted ingestion endpoint or cloud storage for streams: devices can't post to DLWAY's server, by design.
- Hard real-time control loops (USB and the browser can't guarantee timing).
- Object detection and segmentation models, and processing video files frame by frame.
- Microphone capture as a sensor. This would be a small follow-up on top of the recorder if wanted.

## 10. Sources

- Web Serial: [MDN, Web Serial API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Serial_API) (available in dedicated workers); [MDN, WorkerNavigator.serial](https://developer.mozilla.org/docs/Web/API/WorkerNavigator/serial); [MDN, Serial.getPorts()](https://developer.mozilla.org/docs/Web/API/Serial/getPorts); [Chrome, Read from and write to a serial port](https://developer.chrome.com/docs/capabilities/serial); the worker connect/disconnect caveat in [Mozilla bug 2014794](https://bugzilla.mozilla.org/show_bug.cgi?id=2014794).
- Firefox support: [Mozilla Hacks, Announcing Web Serial support in Firefox](https://hacks.mozilla.org/2026/05/web-serial-support-in-firefox/); [Hackster, Web Serial in Firefox 151](https://www.hackster.io/news/mozilla-finally-adds-web-serial-support-to-firefox-starting-in-firefox-151-74ea75fdb9c6).
- Web Bluetooth support: [caniuse, Web Bluetooth](https://caniuse.com/web-bluetooth).
- Arduino Serial Plotter format: [ArduinoSerialPlotterProtocol.md](https://github.com/arduino/Arduino/blob/master/build/shared/ArduinoSerialPlotterProtocol.md).
- References for the algorithms: [SciPy signal reference](https://docs.scipy.org/doc/scipy/reference/signal.html); [OpenCV Canny tutorial](https://docs.opencv.org/4.x/da/d22/tutorial_py_canny.html).
- Repository, read 25 November 2026: every file linked in [§2](#2-where-we-are).

## 11. Progress

### 11.1 Written 25 November 2026

The user answered the open decisions: **both** sensors and computer vision are needed, **USB only** for devices, and the **simulated board's tests are enough** (no real-hardware pass). D1 was therefore taken as "both, P1–P3 together", D6 as USB, D8 as "simulated tests suffice". D2, D3, D4 and D5 took the plan's recommendations. D7 (the optional Python bridge) is shipped as a documented extra.

**Built and tested**

| Plan item | Where | Checked by |
| --- | --- | --- |
| W5 signal library (FFT incl. Bluestein, windows, Butterworth SOS, sosfilt, sosfiltfilt, notch, Savitzky–Golay, median, Hampel, Welch, spectrogram, peaks with prominence and width, Hilbert, resample_poly, detrend, window features) | [lib/signal/](lib/signal) | 73 tests against fixtures made by [build-signal-fixtures.py](scripts/build-signal-fixtures.py) (NumPy 2.4.4, SciPy 1.17.1); filters agree to 1e-8, spectra to 1e-9 |
| W7 vision library (grey, HSV, blurs, Sobel/Scharr/Laplacian, **Canny**, thresholds incl. Otsu and adaptive, morphology, histogram equalisation, connected components, colour mask, features, operation stack, OpenCV code writer) | [lib/vision/](lib/vision) | 63 tests against [build-vision-fixtures.py](scripts/build-vision-fixtures.py) (OpenCV 4.11): Canny, HSV, thresholds, morphology, equalisation and components are identical to cv2; 8-bit blurs are within one grey level (OpenCV uses fixed point) |
| W1/W2 transport and parsers (Web Serial with options, remembered ports, write, DTR/RTS, readable errors; WebSocket; simulator), format detection (plotter, columns, JSON lines), time sources with `millis()` wrap and restart handling, burst spreading | [lib/dataHub/streaming/](lib/dataHub/streaming) | 74 tests, simulated board on a fake clock |
| W3/W4 recorder: Studio-level service, in-memory columns, labels and markers, safekeeping in IndexedDB every 2 s with recovery, save as a dataset or as a session under earlier ones, live scope with min/max decimation | [recorderService.ts](lib/dataHub/streaming/recorderService.ts), [components/studio/recorder/](components/studio/recorder) | service tests (fake clock, unplugged board, project changed, failed save, recovery); screens rendered on the server |
| W6 thirteen signal steps in PrepFlow and pipelines, with the Python export | [transforms/signal/](lib/ml/preprocessing/transforms/signal) | 30 step tests + **25 parity cases that run the exported Python in a real interpreter** and compare with the browser |
| W6 Signal Lab (filter designer, spectrum, spectrogram, peaks, SciPy code, same-in-PrepFlow tab) | [components/studio/signal/](components/studio/signal), [labCode.ts](lib/signal/labCode.ts) | code and steps tested to match the lab's chain |
| W8 seven image steps, Image Lab with live camera, photos saved as an image dataset | [imaging/visionSteps.ts](lib/ml/preprocessing/transforms/imaging/visionSteps.ts), [components/studio/imagelab/](components/studio/imagelab) | 12 step tests; every operation proven to give exactly the lab's picture through its PrepFlow step |
| W9 pipeline step **Record from a device** (remembered USB port, simulated board or WebSocket; adds the run as a session) | [captureDeviceAdapter.ts](lib/pipelines/adapters/captureDeviceAdapter.ts), [CaptureDeviceForm.tsx](components/studio/pipelines/editor/config/CaptureDeviceForm.tsx) | 9 tests |
| W11 docs: two site pages, [stream-capture.md](docs/stream-capture.md), five example sketches and the bridge in [public/examples/](public/examples) | | site docs/SEO audits |

Entry points: Add data → Live stream / device; **Ctrl K** in Data Hub (Record from a sensor, Open Image Lab, Open in Signal Lab for each recording); the recorder's saved screen.

**Where it differs from the plan**

- **No chunk partitions.** A recording is held in memory and written as one Parquet version when it stops (or from the safekeeping copy). The O(n²) re-saving of the old capture is gone, but a recording is capped at 1,000,000 samples and a dataset at 2,000,000 when sessions are added. *Publish while recording* (D2) is not built.
- **Reading stays on the page**, not in a worker (P0 spike 1 was not run). A busy page could in principle delay reading; the 4 ms burst spreading and 64 KB port buffer are the mitigation.
- **Unreadable lines are counted and listed (the first 200), not kept as rows.** The plan said to keep them; rows full of empty channels would have broken the filters.
- **No separate ring buffer**: the recording's own columns serve the live view.
- **"Add to PrepFlow" is a hand-off, not automatic.** The labs show the exact steps and settings, and open PrepFlow on the dataset; they do not insert the nodes themselves (the PrepFlow store needs the panel mounted to attach a dataset).
- **Vision**: connected components and objects are built; contour tracing, bilateral filter, CLAHE, Hough, HOG and LBP are not. The photo set saved from the camera is an image-folder dataset; it needs *Make a table for training* before the image steps can read it.
- **Spectrogram step** gives a long table (time × frequency); the heatmap is drawn in the Signal Lab only.
- **Not built (P5, P4 remainder):** Process-signals step for recordings past 200,000 rows, Bluetooth LE, MQTT, binary frames, several boards at once, live predictions and sending results back to the board, sequence input to the Model Builder (P0 spike 4 was not run), the pipeline template. The new image-ingest and signal steps are not yet in the Copilot's operation tool list beyond the step's config schema name.

**Not verified in a browser.** The Studio's sign-in check blocks the usual headless run, so the screens were checked by rendering them on the server, by type checking and by lint, not by clicking. Things to look at first: the port prompt and a real Arduino at 9600 and 115200 baud; the red recording button's position at the bottom left; the live plot at 1 kHz; the camera permission prompt and Canny at a few frames a second; dark mode on the new screens; narrow windows.

### 11.2 Next, in order

1. Click through it with a real board and the camera (the list above), and fix what the screens do wrong.
2. P0 spike 1 (reading in a worker) if a 1 kHz board drops lines on a lab PC.
3. Publish-while-recording with chunk partitions, if recordings longer than about 2 hours are needed.
4. The Process-signals pipeline step for very large recordings (the pipeline template and the Copilot entries are done, see [11.3](#113-finished-26-november-2026)).
5. P5 as the course asks (Bluetooth LE, MQTT, live predictions).

### 11.3 Finished 26 November 2026

The user asked for what remained of this plan to be finished alongside the analytics work. Done:

| Left over | What was done | Checked by |
| --- | --- | --- |
| "Add to PrepFlow" was a hand-off, not automatic | The Signal Lab and the Image Lab now put their steps on the PrepFlow canvas, chained from the dataset's Source (attached if it is not on the canvas), each step configured. They are added as a new branch and nothing already there is moved. The Image Lab starts at the dataset open in Data Hub when it has a picture column (`image`, `picture`…, or `media_ref`), and otherwise adds the steps loose. | [addStepsToFlow.ts](lib/ml/preprocessing/addStepsToFlow.ts); [addStepsToFlow.test.ts](__tests__/preprocessing/addStepsToFlow.test.ts), which also **runs the chain** (notch, low-pass, spectrum) and checks the 50 Hz hum is gone and the 5 Hz signal kept |
| Pipeline template | **Record from a device, then train and evaluate**: record → split → train a saved model graph → evaluate. The device is left to set in the first step. | [templates.test.ts](__tests__/lib/pipelines/templates.test.ts), including the graph validator |
| Copilot entries | Nothing to add: the Copilot lists PrepFlow's operations from the registry, so every signal and image step is already offered and can be saved into a flow. A test now fails if one stops being offered. | addStepsToFlow.test.ts |
| CLAHE and bilateral filter | `clahe` and `bilateralFilter` in [lib/vision](lib/vision), as steps in the Image Lab and PrepFlow (*Blur or sharpen → Edge-keeping*, *Grey, contrast and brightness → Local contrast*) and in the OpenCV code writer. **CLAHE equals OpenCV byte for byte**, including pictures that divide into tiles on one side only (OpenCV adds a whole row of tiles there, and so does this). The bilateral filter is within one grey level of cv2 and equal on most pixels. | [reference.test.ts](__tests__/vision/reference.test.ts) against OpenCV 4.11 ([fixtures script](scripts/build-vision-fixtures.py)) |

Two facts learned on the way:

- **The OpenCV wheel answers a bilateral filter of size 5 differently from sizes 7 and up** (it rounds down where the general code rounds to nearest), so cv2 itself gives two answers. The fixtures leave size 5 out, and the filter here follows the general code.
- **"Make a table for training" is not in this working tree.** It is on the `picture-heads` branch (the `DLWAY-work` worktree). The Image Lab and the docs no longer name it; they say a folder of pictures dropped into Data Hub makes a table with the pictures in `media_ref`. Whether the image steps read the structured image-folder dataset that the Image Lab saves its photos as, in this tree, was **not checked**: they read a `media_ref` or picture column of a table.

**Still not built at the time (all built since: see [11.4](#114-the-rest-built-26-november-2026))**

- *Process-signals* pipeline step for recordings past 200,000 rows (needs the large-table machinery to cut by session; PrepFlow's signal steps hold the table in memory).
- Live predictions on the stream and sending the answer back to the board.
- *Publish while recording* and chunk partitions (a recording is one Parquet version written when it stops).
- Reading the port in a worker (needs a real board that drops lines to be worth doing).
- Contour tracing, Hough, HOG and LBP.
- Bluetooth LE, MQTT, binary frames, several boards at once: out of scope for now (the user chose USB only).
- A pipeline step that runs a PrepFlow flow on the recording that an earlier step just made: `prepFlow.runGraph` has no input port, so the template stops at the recording; signal steps are applied in PrepFlow and the result trained on. Giving that step an input port is the way to a "record → features → model" template.

### 11.4 The rest, built 26 November 2026

The user asked for everything §11.3 still listed as not built. Built and tested (still not in a browser, and still no real board):

| Item | What it is | Checked by |
| --- | --- | --- |
| **A "record → features → model" template** | `prepFlow.runGraph` got an optional **after** input (a Dataset). A step wired into it runs first, and every source bound to the same dataset reads the exact version that step just made, not whatever is latest. Template **Record from a device, make features, then train and evaluate**: record into the table the flow reads, run the flow, split, train, score. The step's version is unchanged (the new port is optional), so saved pipelines still validate. | [prepFlowGraphAdapter.test.ts](__tests__/lib/pipelines/prepFlowGraphAdapter.test.ts) (the pinned version is read, a version of another dataset changes nothing), [templates.test.ts](__tests__/lib/pipelines/templates.test.ts) (the real graph validator) |
| **Long recordings and publish while recording** | [recordingPieces.ts](lib/dataHub/streaming/recordingPieces.ts): the recording is written out as Parquet pieces (50,000 samples each) kept as a partitioned table, and `Recording.release` lets go of what is written, keeping the latest 30,000. A version only lists the pieces, so **Publish now**, and an optional automatic publish every N minutes, are cheap, and the dataset can be read while it records. The recording is one session; samples keep their numbers. Up to 20,000,000 samples. **Recovery** carries on in the same dataset from what was last published (safekeeping chunks the dataset already holds are let go of). | [recordingPieces.test.ts](__tests__/streaming/recordingPieces.test.ts), [recorderServiceLong.test.ts](__tests__/streaming/recorderServiceLong.test.ts) (a simulated board on a fake clock, real dataset storage, a crash and recovery), and [recordingPieces.live.test.ts](__tests__/live/recordingPieces.live.test.ts) **on the real DuckDB-WASM** (real Parquet, the types, the session names read through the engine) |
| **Process signals** (pipeline step) | [processSignalsAdapter.ts](lib/pipelines/adapters/processSignalsAdapter.ts): runs a PrepFlow flow of **signal steps only** over a table too big to hold, one session at a time, writing the result as pieces. Signal steps already work inside one session, so cutting by session changes nothing. A session longer than the limit stops the run and is named. | [processSignals.test.ts](__tests__/lib/pipelines/processSignals.test.ts), and [processSignals.live.test.ts](__tests__/live/processSignals.live.test.ts) on the real DuckDB-WASM: **the same numbers as running the flow over the whole table** (to 1e-9) on three sessions |
| **Live predictions and sending back to the board** | [livePredictor.ts](lib/dataHub/streaming/livePredictor.ts), [liveModel.ts](lib/dataHub/streaming/liveModel.ts), [LivePanel.tsx](components/studio/recorder/LivePanel.tsx). A trained model runs on the signal as it comes in, in one TF.js worker that stays up. Its inputs are read off the model: channel names (the latest reading) or `<channel>_<feature>` names (the latest window, put through the Window features step itself). Answers can be written back to the port: the label, label and confidence, or the class number; only on a change; only above a confidence. | [livePredictor.test.ts](__tests__/streaming/livePredictor.test.ts): a real TF.js network on the simulated motion board says calm, then active; what is sent; every refusal. [recorderServiceLong.test.ts](__tests__/streaming/recorderServiceLong.test.ts): finding and loading stored models |
| **Reading the port in a worker** | [public/serial-worker.js](public/serial-worker.js) reads the port and stamps each chunk as it arrives. A SerialPort cannot be handed to a worker (checked against the Web Serial IDL), so the worker finds the same port among the allowed ones by USB ids and its place among identical boards; if it cannot, **before opening anything**, the page reads the port as before. | [serialWorker.test.ts](__tests__/streaming/serialWorker.test.ts) runs the **real worker script** in a sandbox against a fake port: order of bytes, early bytes kept, write, signals, framing errors, unplugging, every fallback |
| **LBP, HOG, Hough** | [texture.ts](lib/vision/texture.ts), [hough.ts](lib/vision/hough.ts). Local binary patterns (all methods) equal scikit-image exactly; HOG equals it to 7 digits; Hough lines equal `cv2.HoughLines` line for line; Hough circles follow OpenCV's gradient method and find the same circles to within a pixel or two, **reading each radius a little differently (cv2's reads small)**. As Image Lab operations, two PrepFlow steps (*Describe texture*, *Find lines and circles*), picture features (`lbp_10`, `hog_36`) and OpenCV / scikit-image code. | [reference.test.ts](__tests__/vision/reference.test.ts) against OpenCV 4.11 and scikit-image 0.25; [opencvCode.live.test.ts](__tests__/live/opencvCode.live.test.ts) runs the code the lab writes in **real Python** and compares |

**Not done, and why**

- **Contour tracing** (left out then; built on 30 November 2026, see [11.5](#115-contour-tracing-bluetooth-mqtt-binary-frames-and-several-boards-30-november-2026)).
- **The worker and the port have not met a real board.** What is checked is the protocol and the fallbacks. A real Chrome, a real Arduino and a busy page are what is left.
- **Live prediction has not run in a browser.** It uses the same TF.js worker as batch prediction, which the browser tests did cover, but the first click should be on a real model and a real board.
- **A published recording is read by whatever reads the dataset**: PrepFlow loads a partitioned version whole, so a table past a few hundred thousand rows should go through **Process signals** rather than the flow editor.

### 11.5 Contour tracing, Bluetooth, MQTT, binary frames and several boards (30 November 2026)

The user asked for what §11.4 left out, and lifted the "USB only" decision.

| Item | What it is | Checked by |
| --- | --- | --- |
| **Contour tracing** | [contours.ts](lib/vision/contours.ts): Suzuki–Abe border following as `cv2.findContours` does it (all four retrieval modes, none/simple), area, length, box, centroid, convex hull, `approxPolyDP`, drawing. An Image Lab operation with a table of the shapes found; a method of the PrepFlow step *Find outlines, lines and circles*; seven picture features (shapes, holes, and the largest shape's length, roundness, solidity, aspect and corners); the OpenCV code writer. | [contoursOpencv.live.test.ts](__tests__/live/contoursOpencv.live.test.ts): 400 random pictures, **point for point equal to OpenCV 4.11** (order, hierarchy, measures, simplification, drawing); fixed cases in [reference.test.ts](__tests__/vision/reference.test.ts); [opencvCode.live.test.ts](__tests__/live/opencvCode.live.test.ts) |
| **Bluetooth LE** | [ble.ts](lib/dataHub/streaming/ble.ts): Nordic UART, HM-10 (FFE0) or a named service; characteristics picked by what they can do (the micro:bit swaps the Nordic numbers); writing in 20-byte pieces; a dropped device ends that board. | [mqttBle.test.ts](__tests__/streaming/mqttBle.test.ts) with a stand-in Bluetooth. **No real device, no browser.** |
| **MQTT over WebSocket** | [mqtt.ts](lib/dataHub/streaming/mqtt.ts), a small MQTT 3.1.1 client (no new dependency): login, wildcards, quality 0 (1 and 2 acknowledged), pings, publish for send-back. Recorder source and *Record from a device* transport; the pipeline holds the **name** of a browser-kept secret, never the password. | mqttBle.test.ts, and [mqttBroker.live.test.ts](__tests__/live/mqttBroker.live.test.ts) **against a real broker (aedes over WebSocket)** |
| **Binary frames** | [binary.ts](lib/dataHub/streaming/binary.ts): header, typed fields with scale and offset, byte order, five checksums, resynchronising; the setup writes the Arduino code that sends the frames. | [binary.test.ts](__tests__/streaming/binary.test.ts) (published CRC check values), [arduinoFrames.live.test.ts](__tests__/live/arduinoFrames.live.test.ts): the generated code and the example sketch **compiled with g++** and decoded |
| **Several boards** | Up to four in one recording, any mix. Labels and markers go on all; one session per board in one dataset (a dataset per further board for long recordings); a board that drops out stops alone. | [multiBoard.test.ts](__tests__/streaming/multiBoard.test.ts), [multiBoardSave.test.ts](__tests__/streaming/multiBoardSave.test.ts) |

**Limits and what is not checked**

- Nothing here has been clicked in a browser or run on real hardware (Bluetooth most of all). Web Bluetooth exists in Chrome and Edge on computers and Android only.
- Bluetooth is not offered in pipelines (a device opens only on a click). A chosen Bluetooth device is forgotten when the page reloads.
- Classic Bluetooth serial (HC-05) is read as a USB serial port after pairing in the operating system; not checked.
- Binary frames are fixed-size (no length byte, no COBS or SLIP framing).
- MQTT brokers need a WebSocket listener, and `wss://` (or `ws://localhost`).
- Boards are not clock-synchronised: each session's `t` starts at its own first sample; `received_at` is the computer's clock.
