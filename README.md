# 🛡️ FileGuard FIM

### Cross-Platform File Integrity Monitoring System

**Monitor File Integrity. Detect Changes. Stay Informed.**

FileGuard FIM is a lightweight, standalone, local-first File Integrity Monitoring (FIM) system developed using Python. It monitors selected files and directories, detects filesystem changes, verifies integrity using SHA-256 hashing, and generates security alerts through a local web dashboard.

Inspired by the File Integrity Monitoring capabilities of Wazuh, FileGuard aims to provide a simpler monitoring solution without requiring complex infrastructure.

<p align="center">

  **Developed by Isha Sonaria**

</p>

---

## 📌 Project Overview

FileGuard FIM provides endpoint-level filesystem monitoring for Windows and Kali Linux.

It combines real-time filesystem event monitoring, cryptographic hash verification, baseline management and periodic reconciliation to help identify unexpected file changes.

The application includes five primary modules:

- Dashboard
- Inventory
- Events
- Alerts
- Settings

All monitoring records are stored locally using SQLite.

## ✨ Key Features

### 🔍 File Integrity Monitoring
- Real-time filesystem monitoring using Watchdog.
- File creation detection.
- File modification detection.
- File deletion detection.
- File rename and movement correlation.
- Directory activity monitoring.

### 🔐 Integrity Verification
- SHA-256 file hashing.
- Trusted baseline creation.
- Baseline comparison.
- Current file inventory.
- Authorized baseline updates.
- Chunk-based hashing for large files.

### 📊 Periodic Reconciliation
- Independent filesystem scanning.
- Detection of missed filesystem notifications.
- Inventory reconciliation.
- Recovery scanning.
- Configurable scan intervals.

### 🚨 Security Alert System
- Automatic alert generation.
- Configurable severity rules.
- Critical, High, Medium, Low and Info alerts.
- Alert acknowledgement.
- Alert resolution.
- Alert history.
- Duplicate notification suppression.

### 🖥️ Local Web Dashboard
- Security overview.
- File inventory.
- Event history.
- Alert management.
- Monitoring configuration.
- Activity statistics.

### 🔔 Notifications
- Dashboard alerts.
- Windows desktop notifications.
- Linux desktop notifications.
- Optional sound notifications.

### 🌐 Cross-Platform Support
- Windows 10 and Windows 11.
- Kali Linux.

---

## 🏗️ Architecture

FileGuard FIM uses a modular architecture:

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
| Data Visualization | Chart.js |
| Testing | pytest |

---

## 📸 Dashboard Preview

Add genuine screenshots of your running application here.

Recommended screenshots:

| Screenshot | Description |
|---|---|
| Dashboard | Monitoring overview and statistics |
| Inventory | Monitored files and SHA-256 hashes |
| Events | Filesystem activity history |
| Alerts | Generated security alerts |
| Settings | Monitoring paths and configuration |


## ⚙️ Installation

### Windows 10 / 11

**Prerequisites:**
- Python 3.12 or 3.13.
- PowerShell.

Clone the repository:

```powershell
git clone https://github.com/ishasonaria568-prog/fileguard-fim.git
```

Navigate into the project:

```powershell
cd fileguard-fim
```

Run the installer:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install_windows.ps1
```

Start FileGuard:

```powershell
.\scripts\start_windows.ps1
```

### Kali Linux

**Prerequisites:**
- Python 3.12 or 3.13.
- Bash.

Clone the repository:

```bash
git clone https://github.com/ishasonaria568-prog/fileguard-fim.git
```

Navigate into the project:

```bash
cd fileguard-fim
```

Make the scripts executable:

```bash
chmod +x scripts/install_linux.sh scripts/start_linux.sh
```

Install dependencies:

```bash
./scripts/install_linux.sh
```

Start the application:

```bash
./scripts/start_linux.sh
```

### Access Dashboard

Open your browser:

```text
http://127.0.0.1:5000
```

---

## 🛠️ Initial Configuration

After starting FileGuard:

1. Open the web dashboard.
2. Navigate to Settings.
3. Add the directories you want to monitor.
4. Configure excluded files and directories.
5. Configure the reconciliation interval.
6. Configure alert rules.
7. Enable your preferred notification settings.
8. Run the initial reconciliation scan.

**Note:** Monitor only explicitly selected directories. Avoid monitoring the entire operating system root during initial testing.

---

## 📂 Dashboard Modules

| Module | Function |
|---|---|
| Dashboard | Monitoring overview and activity statistics |
| Inventory | File metadata and integrity information |
| Events | Detected filesystem changes |
| Alerts | Security notifications and alert management |
| Settings | Monitoring and application configuration |

---

## 🚨 Alert Severity Levels

| Severity | Description |
|---|---|
| CRITICAL | Changes to configured sensitive or protected files |
| HIGH | Important configuration or executable file changes |
| MEDIUM | Changes to monitored application files |
| LOW | New files or directories |
| INFO | Monitoring and scan status notifications |

Alert severity depends on configured rules and monitored paths. A file modification does not automatically indicate malicious activity.

---

## 🧪 Testing

Run the test suite:

```bash
pytest -v
```

The project includes tests for:

- SHA-256 hashing.
- Filesystem monitoring.
- Scanner functionality.
- Baseline management.
- Event processing.
- Reconciliation.
- Alert generation.
- API functionality.

Run tests on the actual target operating systems before claiming cross-platform compatibility.

---

## 🔒 Security Considerations

- The dashboard binds to localhost by default.
- Monitoring paths are explicitly configured.
- SHA-256 is used for integrity verification.
- Trusted baselines are maintained separately from current inventory.
- Symbolic links are not followed by default.
- Monitoring errors and incomplete scans should be recorded.
- Local database and configuration protection depend on operating-system permissions.

**Security limitation:** FileGuard FIM is a local monitoring application. An attacker with sufficient privileges over the same system may be able to tamper with the monitoring application or its stored records. It is not a replacement for a hardened enterprise endpoint security platform.

---

## 🗺️ Development Roadmap

- [x] Modular Python architecture.
- [x] SHA-256 hashing engine.
- [x] Baseline management.
- [x] Watchdog monitoring integration.
- [x] Periodic reconciliation.
- [x] Event processing.
- [x] Alert generation.
- [x] SQLite persistence.
- [x] Flask dashboard.
- [ ] Verified Windows release testing.
- [ ] Verified Kali Linux release testing.
- [ ] Performance and reliability benchmarking.
- [ ] Packaged release distribution.

---

## 👨‍💻 Developer

**Isha Sonaria**

Cybersecurity | Blue Team | SOC | Python Development

GitHub: https://github.com/ishasonaria568-prog

---

## 📄 License

Copyright (c) 2026 Isha Sonaria.

See the [LICENSE](LICENSE) file for licensing terms.

---

**FileGuard FIM — Monitor. Detect. Protect.**
