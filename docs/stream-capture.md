# Stream and hardware capture

Open **Data Hub → Add data → Live stream / device**. Choose a dataset name, connection type and record format, then connect.

- **WebSocket:** a `wss://` feed, or a local `ws://localhost` / `ws://127.0.0.1` bridge. The server must accept DLWAY’s origin and begin sending on connection. Subscription messages and custom authentication headers are not sent. Query tokens entered here are not saved in dataset metadata.
- **Serial / COM:** choose the port through the browser’s permission prompt and match the device’s baud rate. The reader uses 8 data bits, no parity, one stop bit and no flow control.
- **USB:** choose a device through the browser’s permission prompt, filtered by vendor ID and optional product ID. Set its configuration, interface, alternate setting, IN endpoint and transfer size from its documentation. This reader supports devices already exposing UTF-8 data over bulk or interrupt IN transfers. It does not send device-specific initialization commands or decode binary protocols. USB-to-serial adapters should generally use Serial / COM.

Hardware access needs HTTPS or localhost and a browser exposing the relevant API. Permission is requested only when you click to connect. See the browser’s [Web Serial](https://developer.chrome.com/docs/capabilities/serial) and [WebUSB](https://developer.chrome.com/docs/capabilities/usb) documentation.

## Records and storage

Choose **JSON Lines** for one JSON object per newline or WebSocket message. Hardware reads preserve incomplete lines between chunks; stopping captures the final line. Choose **Text** to preserve each line without parsing it.

Each record includes `received_at`, `transport` and the original `payload`. JSON fields become `data.<field>` columns, preserving numeric values for analysis. Nested values stay JSON strings. Invalid JSON and records exceeding the capture’s 256 expanded-field limit keep their original payload and receive `parse_error`.

Data Hub saves a complete dataset checkpoint every five seconds when records have changed. **Stop & save**, changing sources, continuing the wizard and closing it save the final checkpoint. Saved checkpoints are ordinary dataset versions in this browser and project, backed by OPFS and IndexedDB. **Download JSONL** provides an external copy. If storage fails, capture stops and retains records in memory for a save retry or download.

A capture is limited to 20 MB, 50,000 records and 1 MB per record. Capture requires the panel to remain mounted; closing the browser stops it. Browser-local storage is not a cloud backup.

## Use the data in Pipelines

For an existing capture, add its saved dataset as a source using **Read Dataset**. Select **latest ready** to consume the most recent checkpoint, or pin a version for a reproducible run.

For direct WSS capture, add **Capture WebSocket** from the pipeline step palette. Choose the address, format, duration (1–600 seconds), record limit (1–50,000) and output dataset. Each run stops at the duration or record cap and saves the received records as a dataset version. Addresses are saved in pipeline exports, so do not embed secrets in them.

An unexpected disconnect with received records saves that partial window and adds a run diagnostic; no records produces a failed step. Cancelling a pipeline capture stops it before publication. Stream windows are marked as incomplete, so downstream operations cannot treat absent rows as proof of deletion. Pipeline capture runs in the browser while Studio is open.

## GPU help

The Studio toolbar includes **GPU help**. Explorer’s Resources panel also offers guidance when integrated graphics or CPU compute is detected. The themed dialog covers browser acceleration, OS GPU selection, a Windows Chrome launch command and GPU diagnostics, with copy buttons and a link to [Chrome’s troubleshooting guide](https://developer.chrome.com/docs/web-platform/webgpu/troubleshooting-tips).
