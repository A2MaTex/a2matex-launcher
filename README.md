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
