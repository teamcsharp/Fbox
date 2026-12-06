# fBox setup

## Local media conversion setup

Media jobs use an installed ImageBoard's system/mediafetch.js classifier and system/bin/ffmpeg.exe and yt-dlp.exe. Configure trusted absolute paths through `music.configure` (imageBoardRoot, python, modelDir); Music ? Media setup reports every dependency. No model or executable is downloaded by a media job.

The repository setup uses Python 3.11, CPU torch/torchaudio 2.5.1, Demucs 4.0.1, librosa 0.11.0 and soundfile 0.13.1. The local Demucs htdemucs checkpoint is `955717e8-8726e21a.th`. Install these in a dedicated environment and place the checkpoint in the configured model directory. `scripts/media-analyze.py` is bundled as a resource; libraries/weights and ImageBoard remain external dependencies on each client. Separation runs on CPU and can take longer than the clip duration.

Strict offline allows local conversions with installed tools/models and denies remote media imports. Direct downloads use the fBox gateway and a 256 MiB bound. Site extraction invokes installed yt-dlp for the requested range; extractor subprocesses perform their own site requests after the entry URL is approved. They do not support authenticated/DRM media universally. Conversion failures and missing dependencies are shown, never substituted with fabricated tracks.

fBox is a desktop application. It runs locally, needs no account, sends no telemetry and never falls
back to a cloud service. Everything below happens on your own computer.

## Requirements

| | Minimum | Recommended |
|---|---|---|
| System | Windows 10/11 x64, or Linux x64 / ARM64 (macOS builds are not validated yet) | |
| Memory | 8 GB RAM | 16 GB RAM or more |
| Graphics | none (CPU inference works, slowly) | GPU with 6–8 GB VRAM (NVIDIA CUDA, or Vulkan) |
| Disk | 2 GB for the app and caches | 10 GB including an AI model |
| Audio / MIDI | any output device | a USB MIDI keyboard; an M-VAVE FM-1 for hardware work |

## Start

- **Windows:** run `fbox.exe`. It is a single portable file; it does not install anything system-wide.
- **Linux / macOS:** run `sh fbox.sh`. It starts the build for your machine (unpacking it on first use).
  On Ubuntu 24.04 and later the launcher may ask you to run one command with `sudo` (it makes the bundled
  `chrome-sandbox` helper root-owned) — fBox does not run without its security sandbox.

Your data lives in your user profile (`%APPDATA%\fBox` on Windows, `~/.config/fBox` on Linux) and your
projects in `Documents/fBox` unless you choose another workspace. Deleting the application never deletes
projects.

## First run: the setup wizard

The wizard opens automatically the first time. You can cancel and resume at any step, repair a failed step,
and reopen it later from **Help → Setup wizard…**.

1. **Detect** — operating system, CPU, memory, graphics card and its memory, acceleration (CUDA / Vulkan /
   Metal / CPU), free disk space, audio and MIDI endpoints and USB devices. Nothing is guessed: what cannot
   be read is shown as unknown.
2. **Find existing tools** — an installed Ollama and its models, Blender, compilers, Ghidra and Java. Existing
   installations are reused. An Ollama that is too old for the recommended model is reported with what to do.
3. **Profile** — *Standalone* (default: everything local), *Private network* (also use inference servers you
   approve on your own network) or *Developer*.
4. **Network servers (optional)** — add an inference server by host, port or URL. fBox tests it and shows
   it as reachable, incompatible, unauthorized or offline, with its models, tool-calling support and latency.
   fBox never scans networks on its own; a bounded probe of your own subnet runs only if you ask for it.
5. **AI model** — fBox proposes a small local model (about 4 B parameters by default, a 7–8 B option) that
   fits your hardware and shows the download size and memory estimate. **Nothing is downloaded until you
   consent.** Downloads resume after interruption and are verified. You can also reuse models you already have.
6. **Firmware tooling** — the emulator is built in. Compilers are provisioned here: Zig (open source) can be
   downloaded automatically; the vendor compiler needed to produce flashable firmware is downloaded from the
   vendor only with your consent, or you can point fBox at your own copy. Ghidra and Blender are optional.
7. **Configure** — workspace, cache and model folders, device profile, audio and MIDI routing.
8. **Smoke test** — local inference, a tool call, a firmware build or verified fixture, the emulator, audio /
   MIDI and device detection. Each check reports pass, fail or blocked with a remediation; a check that could
   not run is never reported as passed.

## Settings

**File → Settings…** lets you change the profile, switch models and roles, manage servers, toggle **strict
offline** (no external data transmission of any kind), repair dependencies, export a diagnostics file (it
contains no secrets), view the network audit log and see what an uninstall removes and keeps.

Credentials (for example an API key of a private inference server) are stored in the operating system's
credential storage, never in settings or project files.

## Connecting an FM-1

Connect the FM-1 by USB. It appears as a MIDI device and an audio input. fBox can play it, record its audio
and MIDI, and compare it with the built-in emulator. Writing firmware to a device always requires your
explicit approval for each flash and a verified backup first — read [recovery.md](recovery.md) before
flashing anything.

## Offline use

After setup, editing, documentation search, emulation, audio, tests and local inference work without a
network. Catalog refresh and downloads need a connection and are refused in strict offline mode, while
everything already downloaded keeps working.

## Sharing fBox

**File → Export customer copy…** writes a zip with the application, launcher, documentation and licence
notices that someone else can unpack and run. It never contains your settings, credentials, servers,
projects (unless you select them), device backups, firmware library or models.
