# A2MaTeX Launcher

A2MaTeX Launcher is a desktop application built with **Electron and React** that serves as the client-side platform for the A2MaTeX Android automation tools marketplace.

The launcher allows users to access their purchased automation tools, configure execution parameters, select Android devices, and run automation workflows through the integrated Go Runtime.

## Features

- **Desktop Application:** A cross-platform desktop experience powered by Electron.
- **User Authentication:** Sign in to access your account and available tools.
- **Tool Management:** Access and manage automation tools available to your account.
- **Android Device Integration:** Select connected Android devices for automation.
- **Runtime Execution:** Execute automation tools through the integrated Runtime.
- **Parameter Configuration:** Configure tool-specific parameters before execution.
- **Execution Monitoring:** Monitor runtime status and manage automation execution.
- **Updates:** Support for updating the launcher and its associated runtime or tools.

## Tech Stack

- **Electron** — Desktop application framework.
- **React** — User interface.
- **JavaScript** — Application logic.
- **Vite** — Development and build tooling through Electron Forge.
- **Go Runtime** — Automation workflow execution.
- **Android Debug Bridge (ADB)** — Android device communication.

## Prerequisites

Before running the project, ensure the following software is installed:

- [Node.js](https://nodejs.org/) — Use a version compatible with the project's dependencies.
- npm — Included with Node.js.

Additional requirements for Android automation development:

- Android SDK Platform Tools, including ADB.
- An Android emulator or a physical Android device with USB debugging enabled.

> **Note:** The Android SDK and ADB requirements apply when developing or testing Android device integration. Their availability in a packaged release depends on the launcher’s runtime and dependency-bundling configuration.

## Getting Started

### 1. Clone the repository

```bash
git clone https://github.com/A2MaTex/a2matex-launcher.git
cd a2matex-launcher
```

### 2. Install dependencies

```bash
npm install
```

This installs the dependencies defined in `package.json`.

### 3. Run the application in development mode

```bash
npm start
```

## Product library downloads

Set `VITE_API_BASE_URL` to the backend API base, including `/api/v1`. Set
`VITE_PACKAGE_STORAGE_ORIGINS` before building to the comma-separated HTTPS
origins used by the backend's signed package URLs and any storage redirects.
For a running installation, `A2MATEX_PACKAGE_STORAGE_ORIGINS` can supply the
same list. For example, use `https://packages.example.com` without a bucket or
object path. Use an authorized Customer account with access to the product
library and package-download endpoints.

Packages are installed under the Windows Documents folder at
`a2matex/products/<productId>/package.a2m`. Use `npm test` to run package
installation and recovery tests.

## Test a protected Product run

Use a staging Backend with execution authorization enabled, a Customer
entitled to the installed package, and a local Runtime with the matching
verification key and at least one READY Android device. In the PowerShell
session that starts Runtime, set the Production authorization variables.
Use a trusted JSON file that maps each Backend signing key ID to its PEM
public verification key.

```powershell
$env:A2MATEX_RUNTIME_PRODUCTION_AUTHORIZATION_ENABLED = 'true'
$env:A2MATEX_RUNTIME_PRODUCTION_VERIFICATION_KEYS = Get-Content -LiteralPath 'C:\path\to\staging-verification-keys.json' -Raw
make run
```

Run these commands in the Runtime repository. If Runtime is already running,
restart it so it reads the new configuration. A prepare response of HTTP 503
with `authorization_disabled` in the Runtime log indicates authorization was
disabled when Runtime started.

Enable the Run flow before starting Launcher in a separate PowerShell session.

```powershell
$env:VITE_ENABLE_PRODUCT_RUN = 'true'
npm start
```

Open **Run Tool**, choose devices, enter inputs, and press **Run**. The
Product Library shows the admitted run. Use **Refresh run status** to read
its latest status.

## Windows x64 installer with bundled Runtime

Place the versioned Runtime agent at `resources/runtime/bin/a2matex-runtime.exe`.
Set `A2MATEX_RUNTIME_BINARY` to use a binary from another path.
Keep the Windows ADB executable and its DLLs in `resources/adb`. The build
machine needs Go to compile the small Windows Runtime host. Configure the
release Backend URL and package storage origins with `VITE_API_BASE_URL` and
`VITE_PACKAGE_STORAGE_ORIGINS`.

```powershell
$env:VITE_ENABLE_PRODUCT_RUN = 'true'
$env:A2MATEX_RUNTIME_KEY_ID = '<signing kid of the target Backend>'
$env:A2MATEX_RUNTIME_PUBLIC_KEY_FILE = 'C:\path\to\backend.public.pem'
npm run dist
```

The installer is written to `release/`. In an installed Windows Launcher,
the first Runtime request starts the bundled process and receives a local
session over a private pipe. Launcher shuts down its Runtime on exit.
Development with `npm start` uses the separately started Runtime and its
connection file.

The installed Launcher starts Runtime on the first Runtime request and stops
it on exit. To verify the release, open **Run Tool** and run an entitled product
with a device visible in `adb devices`.

## Project Structure

The project follows an Electron architecture with separate main-process and renderer-process code.

```text
a2matex-launcher/
├── src/
│   ├── main/          # Electron main process
│   ├── preload/       # Secure bridge between processes
│   └── renderer/      # React user interface
├── assets/            # Application assets, if configured
├── forge.config.js    # Electron Forge configuration
├── package.json       # Dependencies and npm scripts
└── README.md
```

### Main Process

Responsible for desktop application lifecycle, native operating-system integrations, window management, and trusted application operations.

### Preload

Provides a controlled API between the renderer and the main process through Electron's context bridge.

### Renderer

Contains the React interface, including authentication, navigation, tool management, device selection, and runtime controls.
