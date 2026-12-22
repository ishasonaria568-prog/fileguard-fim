
# 🛡️ FileGuard FIM

### Cross-Platform File Integrity Monitoring System

**Monitor File Integrity. Detect Changes. Stay Informed.**

FileGuard FIM is a lightweight, standalone, local-first File Integrity Monitoring (FIM) system developed using Python. It monitors selected files and directories, detects filesystem changes, verifies integrity using SHA-256 hashing, and generates security alerts through a local web dashboard.

Inspired by the file integrity monitoring capabilities of Wazuh, FileGuard aims to provide a simpler monitoring solution without requiring complex infrastructure.

<p align="center">
  <strong>Developed by Isha Sonaria</strong>
</p>

---

## 📌 Project Overview

FileGuard FIM provides endpoint-level filesystem monitoring for Windows and Kali Linux.

It combines real-time filesystem event monitoring, cryptographic hash verification, baseline management, and periodic reconciliation to help identify unexpected file changes.

The application includes five primary modules:

- Dashboard
- Inventory
- Events
- Alerts
- Settings

Monitoring records are stored locally using SQLite.

---

## ✨ Key Features

### 🔍 File Integrity Monitoring
- Real-time filesystem monitoring using Watchdog.
- File creation, modification, and deletion detection.
- File rename and movement correlation.
- Directory activity monitoring.

### 🔐 Integrity Verification
- SHA-256 file hashing.
- Trusted baseline creation and comparison.
- Current file inventory.
- Authorized baseline updates.
- Chunk-based hashing for large files.

### 📊 Periodic Reconciliation
- Independent filesystem scanning.
- Detection of changes that may have been missed by filesystem notifications.
- Inventory reconciliation and recovery scanning.
- Configurable scan intervals.

### 🚨 Security Alert System
- Automatic alert generation.
- Configurable severity rules.
- Critical, High, Medium, Low, and Info alert levels.
- Alert acknowledgement and resolution.
- Alert history and duplicate-notification suppression.

### 🖥️ Local Web Dashboard
- Security overview and activity statistics.
- File inventory and integrity information.
- Filesystem event history.
- Alert management.
- Monitoring configuration.

### 🔔 Notifications
- Dashboard alerts.
- Windows desktop notifications.
- Linux desktop notifications.
- Optional sound notifications.

### 🌐 Platform Support
- Windows 10 / Windows 11.
- Kali Linux.

> Platform support should be validated against the specific OS version and environment. See the testing section before treating a deployment as production-ready.

---

## 🏗️ Architecture

```text
          Monitored Directories
                   |
                   v
          Filesystem Monitoring
                (Watchdog)
                   |
                   v
          Event Processing Engine
                   |
                   v
          SHA-256 Integrity Engine
                   |
             +-----+-----+
             |           |
             v           v
          Baseline   Reconciliation
             |           |
             +-----+-----+
                   |
                   v
              Alert Engine
                   |
                   v
             SQLite Database
                   |
                   v
              Flask Backend
                   |
                   v
              Web Dashboard
```

### Technology Stack

| Component | Technology |
|---|---|
| Programming Language | Python |
| Backend Framework | Flask |
| Frontend | HTML5, CSS3, JavaScript |
| Filesystem Monitoring | Watchdog |
| Hashing Algorithm | SHA-256 |
| Database | SQLite |
| ORM | SQLAlchemy |
| Testing | pytest |

---

## 📁 Repository Layout

The Git repository contains an outer project folder and the Python application inside `FileGuard-FIM/`.

```text
fileguard-fim/
├── FileGuard-FIM/
│   ├── app.py
│   ├── config.json
│   ├── requirements.txt
│   ├── backend/
│   ├── core/
│   ├── database/
│   ├── frontend/
│   ├── services/
│   ├── tests/
│   ├── scripts/
│   │   ├── install_linux.sh
│   │   ├── start_linux.sh
│   │   ├── install_windows.ps1
│   │   └── start_windows.ps1
│   ├── data/
│   ├── logs/
│   └── README.md
└── README.md
```

**Important:** Run the Python application commands from the inner `FileGuard-FIM` directory, not from the outer `fileguard-fim` directory.

---

## ⚙️ Installation and Setup

### 1. Clone the Repository

Run this command on either Windows or Kali Linux:

```bash
git clone https://github.com/ishasonaria568-prog/fileguard-fim.git
```

Enter the Python application directory:

**Windows PowerShell**

```powershell
cd fileguard-fim\FileGuard-FIM
```

**Kali Linux**

```bash
cd fileguard-fim/FileGuard-FIM
```

All remaining commands in the relevant operating-system section assume that your terminal is inside this directory.

---

### 🪟 Windows 10 / 11

**Prerequisites**
- Windows 10 or Windows 11.
- Python 3.13 recommended.
- PowerShell.

#### Step 1 — Confirm Python

```powershell
py -3.13 --version
```

If Python 3.13 is not installed, install it and ensure the Python launcher (`py`) is available.

#### Step 2 — Create a virtual environment

```powershell
py -3.13 -m venv venv
```

#### Step 3 — Upgrade pip

```powershell
.\venv\Scripts\python.exe -m pip install --upgrade pip
```

#### Step 4 — Install dependencies

```powershell
.\venv\Scripts\python.exe -m pip install -r requirements.txt
```

#### Step 5 — Create application data directories

```powershell
New-Item -ItemType Directory -Force -Path data, logs
```

#### Step 6 — Initialize the SQLite database

```powershell
.\venv\Scripts\python.exe -c "from pathlib import Path; from services.startup import bootstrap_application; ctx = bootstrap_application(Path('.'), Path('config.json'), auto_start_monitor=False); ctx.shutdown(); print('Database initialized successfully.')"
```

#### Step 7 — Start FileGuard FIM

```powershell
.\venv\Scripts\python.exe .\app.py
```

Keep this PowerShell window open while monitoring is running.

To stop the application, press `Ctrl + C` in the terminal running FileGuard.

> The commands above use the Python 3.13 virtual environment directly. This avoids accidentally creating the environment with a different Python installation when multiple Python versions are present.

---

### 🐉 Kali Linux

**Prerequisites**
- Kali Linux.
- Python 3 and `venv` support.
- Bash.

#### Step 1 — Make the scripts executable

Run from the inner `FileGuard-FIM` directory:

```bash
chmod +x scripts/install_linux.sh scripts/start_linux.sh
```

#### Step 2 — Install FileGuard FIM

```bash
./scripts/install_linux.sh
```

The installer creates the virtual environment, installs the Python dependencies, and initializes the local SQLite database.

#### Step 3 — Start FileGuard FIM

```bash
./scripts/start_linux.sh
```

Keep the terminal open while monitoring is running.

To stop the application, press `Ctrl + C`.

---

### 🌐 Access the Dashboard

Once the application has started, open this address in your browser:

```text
http://127.0.0.1:5000
```

The dashboard is intended for local access on the machine running FileGuard FIM.

---

## 🛠️ Initial Configuration

After starting FileGuard:

1. Open the web dashboard.
2. Navigate to **Settings**.
3. Add the specific files or directories you want to monitor.
4. Configure excluded files and directories, if required.
5. Set the reconciliation interval.
6. Review the alert rules.
7. Configure your preferred notification settings.
8. Run the initial scan or reconciliation, if available in the dashboard.

**Important:** Start with a dedicated test directory. Avoid monitoring the entire `C:\` drive or the whole Linux filesystem during initial testing. Broad monitoring can create a large amount of activity and may encounter protected paths or permission errors.

### Example test directory

**Windows PowerShell**

```powershell
New-Item -ItemType Directory -Force C:\FileGuard-Test
```

Add `C:\FileGuard-Test` in the dashboard Settings before testing file changes.

**Kali Linux**

```bash
mkdir -p ~/FileGuard-Test
```

Add the full path shown by `realpath ~/FileGuard-Test` in dashboard Settings.

---

## 🧪 Verify File Monitoring

Keep FileGuard running and make sure your test directory has been added to the monitored paths.

### Windows PowerShell

**Create a file:**

```powershell
Set-Content C:\FileGuard-Test\test.txt "Original content"
```

**Modify the file:**

```powershell
Add-Content C:\FileGuard-Test\test.txt "Modified content"
```

**Delete the file:**

```powershell
Remove-Item C:\FileGuard-Test\test.txt
```

### Kali Linux

**Create a file:**

```bash
echo "Original content" > ~/FileGuard-Test/test.txt
```

**Modify the file:**

```bash
echo "Modified content" >> ~/FileGuard-Test/test.txt
```

**Delete the file:**

```bash
rm ~/FileGuard-Test/test.txt
```

Check the **Events**, **Inventory**, and **Alerts** sections of the dashboard for the resulting activity.

A successful application startup does not, by itself, prove that every filesystem event is detected. Perform these create, modify, and delete checks on each operating system you use.

---

## 📂 Dashboard Modules

| Module | Function |
|---|---|
| Dashboard | Monitoring overview and activity statistics |
| Inventory | File metadata and integrity information |
| Events | Detected filesystem activity |
| Alerts | Security notifications and alert management |
| Settings | Monitoring paths and application configuration |

---

## 🚨 Alert Severity Levels

| Severity | General meaning |
|---|---|
| CRITICAL | A change matched a configured critical rule |
| HIGH | A change matched a configured high-priority rule |
| MEDIUM | A change matched a configured medium-priority rule |
| LOW | A change matched a configured low-priority rule |
| INFO | Informational monitoring or scan status |

Actual severity depends on the application's configured rules and monitored paths. A file modification is not automatically evidence of malicious activity.

---

## 🧰 Running Tests

Run the test suite from the inner `FileGuard-FIM` directory.

**Windows PowerShell**

```powershell
.\venv\Scripts\python.exe -m pytest -v
```

**Kali Linux**

```bash
.venv/bin/python -m pytest -v
```

The project test suite covers components such as hashing, filesystem monitoring, scanning, baseline management, event processing, reconciliation, alert generation, and API functionality.

Run the tests on the actual target operating systems. A passing test suite does not replace end-to-end monitoring tests on real files and directories.

---

## 🔒 Security Considerations and Limitations

- The dashboard is intended for local access and uses `127.0.0.1` in the documented setup.
- Only explicitly configured paths should be monitored.
- SHA-256 is used for file integrity verification.
- Trusted baselines are compared with the current file state.
- Access to protected operating-system paths may require additional permissions.
- Database and configuration file protection depends on operating-system permissions.
- Monitoring errors, inaccessible files, and incomplete scans should be reviewed.
- Do not assume that a detected change is malicious without investigating its context.

**Security limitation:** FileGuard FIM is a local monitoring application. An attacker with sufficient privileges on the same system may be able to tamper with the application, its configuration, or its stored records. It is not a replacement for a hardened enterprise endpoint security platform or a centrally managed SIEM/EDR solution.

---



## 👨‍💻 Developer

**Isha Sonaria**

Cybersecurity | Blue Team | SOC | Python Development

GitHub: [ishasonaria568-prog](https://github.com/ishasonaria568-prog)

---

## 📄 License

Copyright (c) 2026 Isha Sonaria.

See the [LICENSE](FileGuard-FIM/LICENSE) file for licensing terms.

---

<p align="center">
  <strong>FileGuard FIM — Monitor. Detect. Protect.</strong>
</p>
