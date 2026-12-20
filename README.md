# A2MaTeX Launcher

A2MaTeX Launcher is a desktop application built with **Electron and React** that serves as the client-side platform for the A2MaTeX Android automation tools marketplace.

The launcher allows users to access their purchased automation tools, configure execution parameters, select Android devices, and run automation workflows through the integrated Go Runtime.

[Hướng dẫn build bộ cài Windows x64](#build-launcher-windows-x64)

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

## Build Launcher Windows x64

Chạy các lệnh dưới đây trong **PowerShell**, tại thư mục `a2matex-launcher`.
Dùng cùng một cửa sổ PowerShell để các biến môi trường có hiệu lực đến khi build xong.

| Lệnh | Kết quả |
| --- | --- |
| `npm start` | Chạy Launcher ở chế độ phát triển, cần khởi động Runtime riêng để chạy tool. |
| `npm run build` | Build riêng giao diện React vào `dist/`. |
| `npm run dist` | Đóng gói Electron, Runtime và ADB, sau đó tạo bộ cài NSIS trong `release/`. |

### 1. Chuẩn bị môi trường

Cài Node.js và npm (đã kiểm tra với Node.js 22.12), cùng Go để biên dịch
`runtime-host.exe`. Nếu build cả agent từ source, dùng phiên bản Go đáp ứng
`go.mod` của repo Runtime. Đóng Launcher đang chạy từ thư mục `out/` trước khi build lại.

```powershell
node --version
npm --version
go version
npm ci
Get-ChildItem .\resources\adb
```

Repo đã có `adb.exe`, `AdbWinApi.dll` và `AdbWinUsbApi.dll` trong `resources/adb/`.
Máy build không cần kết nối thiết bị Android.

### 2. Chuẩn bị Runtime

Chọn **một** trong hai cách sau. Script đóng gói lấy agent từ file EXE có sẵn.
Sau khi sửa source Runtime, hãy build lại agent trước khi tạo bộ cài mới.

**Cách A — Build từ source.** Nếu hai repo nằm cạnh nhau và máy đã cài Make,
chạy lệnh sau để tạo agent Windows x64 và trỏ Launcher đến file vừa build.

```powershell
make -C ..\a2matex-runtime build-windows-x64
if ($LASTEXITCODE -ne 0) { throw "Runtime build failed" }
$env:A2MATEX_RUNTIME_BINARY = (Resolve-Path '..\a2matex-runtime\bin\win32-x64\a2matex-runtime.exe').Path
```

**Cách B — Dùng agent đã build.** Đặt file tại
`resources/runtime/bin/a2matex-runtime.exe` và để trống biến môi trường bằng
lệnh bên dưới. Thư mục này được Git bỏ qua nên cần chuẩn bị file sau khi clone.

```powershell
Remove-Item Env:A2MATEX_RUNTIME_BINARY -ErrorAction SilentlyContinue
Get-Item .\resources\runtime\bin\a2matex-runtime.exe
```

Nếu lưu agent ở vị trí khác, đặt `$env:A2MATEX_RUNTIME_BINARY` bằng đường dẫn tuyệt đối tới file đó.

### 3. Cấu hình Backend và khóa xác minh

Đặt ba biến Vite trong `.env` tại thư mục gốc Launcher. Thay các tên miền
`example.com` bằng origin thực tế của URL tải package và các URL chuyển hướng.
Mỗi origin chỉ gồm `https://`, tên miền và cổng nếu có. Phân cách nhiều origin
bằng dấu phẩy, bỏ đường dẫn bucket và tham số của URL đã ký.

```dotenv
VITE_API_BASE_URL=https://api.a2matex.com/api/v1
VITE_ENABLE_PRODUCT_RUN=true
VITE_PACKAGE_STORAGE_ORIGINS=https://storage.example.com,https://cdn.example.com
```

Thêm hai biến sau vào cùng file `.env`. Ví dụ dưới đây dùng khóa staging
của repo Runtime đặt cạnh Launcher. Hãy xác nhận ID và khóa công khai khớp
với Backend đích trước khi phân phối bộ cài.

```dotenv
A2MATEX_RUNTIME_KEY_ID=staging-lease
A2MATEX_RUNTIME_PUBLIC_KEY_FILE=../a2matex-runtime/configs/keys/staging-lease.public.pem
```

Đường dẫn tương đối tính từ thư mục gốc Launcher. Nếu cần đổi khóa cho
một lần build, các biến PowerShell sau sẽ được ưu tiên hơn `.env`.

```powershell
$env:A2MATEX_RUNTIME_KEY_ID = 'replace-with-backend-key-id'
$env:A2MATEX_RUNTIME_PUBLIC_KEY_FILE = (Resolve-Path 'C:\keys\backend.public.pem').Path
```

- `A2MATEX_RUNTIME_KEY_ID` phải khớp `EXECUTION_LEASE_SIGNING_KEY_ID` của BE.
  ID dài 1–64 ký tự, gồm chữ cái ASCII, chữ số, dấu chấm, gạch dưới hoặc gạch ngang.
- File PEM chỉ chứa khóa **công khai Ed25519** tương ứng, bắt đầu bằng
  `-----BEGIN PUBLIC KEY-----`. Launcher đóng gói khóa này vào bộ cài.
  Không đưa khóa riêng của BE vào Launcher hoặc các biến `VITE_*`.

### 4. Chạy test và tạo bộ cài

Kiểm tra trường `version` trong `package.json` trước khi phát hành.
Chạy trực tiếp `npm run dist` sau khi test thành công. Script này đã bao gồm
bước build giao diện.

```powershell
npm test
if ($LASTEXITCODE -ne 0) { throw "Launcher tests failed" }
npm run dist
if ($LASTEXITCODE -ne 0) { throw "Launcher build failed" }
Get-ChildItem .\release -Filter '*.exe'
```

| Đường dẫn | Nội dung |
| --- | --- |
| `.runtime-bundle/runtime/` | Agent, `runtime-host.exe`, `backend.public.pem` và `release.json` |
| `out/a2matex-launcher-win32-x64/` | Ứng dụng đã đóng gói, có thể mở `a2matex-launcher.exe` để kiểm tra |
| `release/A2MaTeX Launcher Setup <version>.exe` | Bộ cài Windows để phân phối, ví dụ `A2MaTeX Launcher Setup 1.0.1.exe` |

Lệnh `dist` dùng `--publish never`. Việc tải bản phát hành lên server là bước riêng.

### 5. Kiểm tra sau khi build

1. Cài file EXE đúng phiên bản trong `release/`. Đóng bản Launcher dev trước khi mở bản vừa cài.
2. Đăng nhập, tải một tool có quyền sử dụng và mở **Run Tool**. Bản cài tự khởi động Runtime khi cần và dừng Runtime khi thoát.
3. Chọn thiết bị Android đã cấp quyền ADB, nhập tham số và bấm **Run**. Kiểm tra kết quả trong **Batch monitor**.
4. Nếu có cả hai bản của cùng một tool, kiểm tra file `package.a2m` trong hai thư mục riêng dưới Windows Documents. Bản public dùng `a2matex/products/<productId>/`, bản private dùng `a2matex/share-products/<productId>/`.

### Lỗi thường gặp

| Dấu hiệu | Cách xử lý |
| --- | --- |
| `Configure Product Run...` | Kiểm tra `VITE_ENABLE_PRODUCT_RUN=true`, URL API dùng HTTPS và danh sách storage origin trong cấu hình production. |
| `Expected a Windows x64 Runtime executable` | Kiểm tra file agent đã chọn và build lại bằng target `build-windows-x64`. |
| `Expected an Ed25519 verification key` | Kiểm tra loại khóa, định dạng PEM và đường dẫn file khóa công khai. |
| `Package storage origin is not configured` | Bổ sung origin được báo lỗi nếu đó là máy chủ lưu trữ tin cậy, rồi build lại. Kiểm tra cả biến ghi đè `A2MATEX_PACKAGE_STORAGE_ORIGINS` trên máy chạy Launcher. |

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
