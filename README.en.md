<p align="center">
  <a href="README.md">简体中文</a> · <strong>English</strong>
</p>

<p align="center">
  <img src="docs/images/brand/hero.en.svg" alt="Chrome Fleet · Independent account browsers, Skill deployment and MCP automation for Codex and Claude Code" width="100%" />
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-8B5CF6?style=flat-square&amp;logo=apache&amp;logoColor=white" alt="License: Apache 2.0" /></a>
  <a href="package.json"><img src="https://img.shields.io/badge/Node.js-24_LTS-5FA04E?style=flat-square&amp;logo=nodedotjs&amp;logoColor=white" alt="Node.js 24 LTS" /></a>
  <a href="package.json"><img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white" alt="TypeScript 5.9" /></a>
  <a href="apps/web/package.json"><img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&amp;logo=react&amp;logoColor=white" alt="React 19" /></a>
  <br />
  <a href="docs/browser-runtime.md"><img src="https://img.shields.io/badge/Chrome-MV3%20%2B%20CDP-2EAD33?style=flat-square" alt="Chrome MV3 + CDP" /></a>
  <a href="compose.yaml"><img src="https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&amp;logo=docker&amp;logoColor=white" alt="Docker Compose" /></a>
  <a href="docs/mcp.md"><img src="https://img.shields.io/badge/MCP-Streamable_HTTP-8B5CF6?style=flat-square&amp;logo=modelcontextprotocol&amp;logoColor=white" alt="MCP Streamable HTTP" /></a>
  <a href="#install-the-chrome-fleet-skill"><img src="https://img.shields.io/badge/Skill-Codex_%7C_Claude_Code-7160D3?style=flat-square" alt="Skill: Codex / Claude Code" /></a>
  <a href="#deployment-and-quick-start"><img src="https://img.shields.io/badge/Linux-x86__64-FCC624?style=flat-square&amp;logo=linux&amp;logoColor=black" alt="Linux x86_64" /></a>
</p>

<p align="center">
  <a href="#product-overview">Overview</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#deployment-and-quick-start">Deployment</a> ·
  <a href="#install-the-chrome-fleet-skill">Skill setup</a> ·
  <a href="#browser-automation-with-mcp">MCP usage</a> ·
  <a href="#stack-and-architecture">Stack</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="#license-and-third-party-notices">License</a>
</p>

**Chrome Fleet is a self-hosted browser workspace.** Each account has its own Chrome profile, proxy settings and remote desktop. Sign in yourself, then let **Codex or Claude Code** work in that browser through MCP. Your own programs can use REST or the TypeScript SDK.

New instances start in **regular Chrome (VNC)**. A signed extension handles tabs and on-demand cookie transfers. You can keep using regular Chrome after signing in. There is no third-party extension to install or file to export by hand.

## Product overview

[![Chrome instance cards with desktop previews, account status, manual session timers, CPU and memory usage](docs/images/screenshots/en/browser-workspace.png)](docs/images/screenshots/en/browser-workspace.png)

Click a preview to enter the desktop or the instance name to open its details. Check the capture time on each preview. A stopped instance may still show its last frame.

| Task | Where to start | Requirements |
| --- | --- | --- |
| Sign in, register or complete verification | Accounts → Create or link an instance → Desktop | Use regular Chrome and complete these steps yourself |
| Open, switch or close tabs | MCP or REST jobs | Both modes. Tab access is on by default in regular Chrome |
| Export or restore cookies | Sessions & backups, MCP or REST | All sites by default in regular Chrome. Callers still need session permissions |
| Read the screen or fill a form using a goal | Sessions & backups → Local vision | Regular Chrome, an Ollama endpoint and an approved origin |
| Let an external client see or interact with a page | MCP or REST desktop tools | Regular Chrome with separate view and control permissions, both off by default |
| Click by selector, extract text, take a page screenshot or transfer site storage | Instance settings → Browser mode | Automation mode |
| Back up a profile or roll back an update | Sessions & backups or Browser updates | Both modes support encrypted snapshots after a clean shutdown |

### Ask your agent to install it

Paste this request into Codex or Claude Code. Use just the first two paragraphs to install the Skill alone. Replace `fleet-host` with your SSH alias or use “this machine” on a local Linux host.

```text
Install skills/chrome-fleet from https://github.com/Scisaga/chrome-fleet.
Read its SKILL.md and references/setup.md first. Check Python 3.10+ and the current client CLI.

Run the bundled scripts/fleet_skill.py install for my user. Use the installed copy
from then on. Tell me where it is and what you need to connect to MCP.

Reuse the service on SSH host fleet-host. For a new installation, follow “Deployment
and quick start” in the current README to deploy the current source. Register MCP with
the installed Skill and verify the connection. Report the dashboard URL, whether I need
to reload my client and which operations the target instance supports.
```

The [Skill setup commands](#install-the-chrome-fleet-skill) can connect to an existing service. A fresh installation using `setup` alone pins the service to `7f0d207`, which predates the runtime migration. To use the extension and vision features described here, [deploy the current source](#deployment-and-quick-start) first. See [per-instance upgrades](docs/operations.md#浏览器运行组件发布) for existing installations.

## Screenshots

These previews use the current frontend with English labels translated for the documentation. The dashboard ships in Chinese. Accounts, sites, jobs and desktop contents are synthetic. Passwords stay masked. Click an image for the full view.

### In-page desktops and card previews

Switch among desktop tabs, enter fullscreen or use the two-way clipboard. The three most recent desktops stay connected. Older tabs reconnect when selected. **Back to cards keeps the manual session open.** Choose **More → End manual control** in the desktop toolbar to release the instance for queued jobs.

[![Two open desktop tabs with clipboard, back to cards and fullscreen controls](docs/images/screenshots/en/desktop-workspace.png)](docs/images/screenshots/en/desktop-workspace.png)

### Sessions and backups

Open **Sessions & backups** and check the extension connection, version and site access. The two filters in this example export cookies that match both the domain and URL. The separate **Site storage** controls require automation mode. A full snapshot covers the entire profile.

[![Connected Chrome extension, cookie export filters, disabled site storage actions and a full snapshot](docs/images/screenshots/en/session-transfer.png)](docs/images/screenshots/en/session-transfer.png)

### Instance access and vision tasks

The new image allows cookie reads and writes for all sites and enables tab management by default. While the instance is idle, an administrator can open **Instance access** and replace `*` with comma-separated domains to restrict cookie access. Clear the field to disable it. This example also lets the local model filter a catalog at `https://catalog.example.test` and preview the results. External clients have no screen access. Set the allowed actions, input and step limit, then check the result against your success criteria.

<p align="center">
  <a href="docs/images/screenshots/en/runtime-access.png"><img src="docs/images/screenshots/en/runtime-access.png" width="47%" alt="Instance access with one origin enabled for the local model and external permissions off" /></a>
  <a href="docs/images/screenshots/en/vision-task.png"><img src="docs/images/screenshots/en/vision-task.png" width="47%" alt="Vision task limited to clicks, text entry and eight steps to preview desk lamps" /></a>
</p>

<details>
<summary>View accounts, linked platforms and sign-in confirmation</summary>

### Account management

Add accounts, inspect bindings and expand linked platforms. You can create a Chrome instance from an unbound account. Adding a record does not sign in to the website.

[![Accounts with confirmed and pending bindings and one account ready for a new instance](docs/images/screenshots/en/account-directory.png)](docs/images/screenshots/en/account-directory.png)

### Platforms

Set the home, account settings and sign-in URLs for each platform. Record the platform account ID and nickname under **Account status** on the instance.

[![Example URLs and enabled status for Google, GitHub, Bilibili and X](docs/images/screenshots/en/platforms.png)](docs/images/screenshots/en/platforms.png)

### Account binding and login confirmation

After signing in and checking the account in regular Chrome, choose **Confirm signed in**. This saves your manual confirmation and leaves the browser mode and desktop session unchanged.

[![Google account binding and separate confirmation controls for Google and a linked platform](docs/images/screenshots/en/account-login.png)](docs/images/screenshots/en/account-login.png)

</details>

<details>
<summary>View instance settings, task history and controlled updates</summary>

### Instance settings

Adjust startup, the VNC password, proxy and browser mode. Idle shutdown only applies in automation mode. Stop regular Chrome manually. Switching modes closes Chrome cleanly, creates an encrypted recovery point and restarts with the same profile.

[![Regular Chrome mode, startup policy, desktop password and instance proxy](docs/images/screenshots/en/instance-settings.png)](docs/images/screenshots/en/instance-settings.png)

### Task center

Filter by date or instance and open a job to inspect its result or find out why it needs human attention. If the outcome is unknown, check the page before trying again.

[![Hourly activity over a week with a screen read in progress and a job awaiting human attention](docs/images/screenshots/en/task-center.png)](docs/images/screenshots/en/task-center.png)

### Controlled browser updates

The platform page shows policies and validated versions. Fleet-wide updates skip regular Chrome (VNC). Choose **Browser updates** on the target instance to upgrade it. Rollback pairs the previous image with its pre-upgrade snapshot.

[![Maintenance window, validated browser versions and recovery controls](docs/images/screenshots/en/browser-updates.png)](docs/images/screenshots/en/browser-updates.png)

</details>

## Deployment and quick start

You need **Linux x86_64, Docker Engine (rootful), Docker Compose and Python 3**. Start Docker and make sure your current user can access it. The host must provide `iptables`, `iptables-restore`, `flock` and the `DOCKER-USER` chain.

```bash
git clone https://github.com/Scisaga/chrome-fleet.git
cd chrome-fleet
sudo ./scripts/fleet init
```

The first `init` creates `.env` and a separate data directory. Review `.env` in the repository root before the first build. If the Google repository no longer carries the template's `CHROME_VERSION`, follow the [image build guide](docker/browser/README.md) to select an available exact version. For optional local vision, set `LLM_URL` and the other [model settings](docs/browser-runtime.md#内网模型与外部控制). Tab management and cookie transfers work without a model.

To access the service from another device, configure `FLEET_BIND_ADDRESS`, `FLEET_PUBLIC_URL` and `FLEET_ALLOWED_ORIGINS` in `.env` after initialization and before starting the service. See [Deployment and operations](docs/operations.md) for configuration, HTTPS, firewall restoration after reboot and troubleshooting.

```bash
sudo ./scripts/fleet firewall
docker compose --profile build build
docker compose up -d
sudo ./scripts/fleet doctor
```

The default management URL is **http://127.0.0.1:8080**, and the data directory is `/var/lib/chrome-fleet`.

Initialization prints the path to the **platform token file**, which defaults to `/var/lib/chrome-fleet/secrets/admin-token`. Read it locally on the server and enter the token on the login page. If you change `FLEET_DATA_ROOT`, the token path changes accordingly.

### Start with your first account

1. In **Accounts**, add an existing account's email, password and optional recovery email. Create or link a Chrome instance from that row.
2. Check that the instance runs **VNC · Regular Chrome**. For an older instance in automation mode, switch back under **Settings → Browser mode** before opening the sign-in desktop.
3. Complete sign-in, CAPTCHAs and two-factor verification yourself. Check the email, then choose **Confirm signed in** under **Account status**. This records your confirmation. The website may require verification again.
4. Choose **More → End manual control** on the desktop toolbar and check the extension connection under **Sessions & backups**. You can now use MCP to manage tabs or [export cookies automatically](#automatic-cookie-export). Switch to automation mode separately if you need selectors.

For accounts created through Google on other platforms, configure the URLs under **Platforms**, then record and confirm each account under **Account status**. See [Account login and session recovery](docs/session-recovery.md#google-人工登录与实例绑定) and [Linked platforms](docs/session-recovery.md#google-关联平台与人工确认).

## Browser automation with MCP

The control service includes MCP. Connect over **Streamable HTTP** to `http://127.0.0.1:8080/mcp` or append `/mcp` to your dashboard URL. Both localhost and LAN connections require `Authorization: Bearer <platform-access-token>`. Give each client a token restricted to the required instances and operations. Users signed in with the initial admin token can briefly reveal and copy it on the **MCP** page.

Open **MCP** in the sidebar to copy the URL, search **43 tools in 7 categories** and select an instance to check its capabilities and required permissions. The [Skill](#install-the-chrome-fleet-skill) also offers a stdio bridge to the same service. For SSH targets the token stays on the server.

[![MCP endpoint, masked token, instance selector and tool catalog](docs/images/screenshots/en/mcp-integration.png)](docs/images/screenshots/en/mcp-integration.png)

### Select a browser by account

> Find the Chrome instance for research@example.test. Open https://example.com in a new tab, wait for the job to finish and list the tabs. Only use that account's instance.

1. Page through `profiles_list`, comparing `googleBinding.email` or `accounts[].expectedIdentity`. Continue only with a unique match.
2. Check `profileId`, `browserMode` and `capabilities.tabs` with `profiles_get`. Regular Chrome with the new extension supports this request.
3. Call `browser_page_open` and poll `jobs_get` with the returned `jobId` until the job succeeds. Submit `browser_pages_list` and fetch the second result. Tab operations require `automate` and job queries require `read`.

### Automatic cookie export

An authorized client can submit an export without opening the website. This example shows the `params` of an MCP `tools/call` request. Replace the sample profile ID and filters and limit the export to the sites you need.

```json
{
  "name": "cookies_export",
  "arguments": {
    "profileId": "cf_00000000-0000-4000-8000-000000000001",
    "domains": ["example.test"],
    "urls": ["https://example.test/shop"]
  }
}
```

Submission requires `session:read`. Poll `jobs_get` with the returned `jobId`. Once the job succeeds, use `result.artifactId` to download the JSON file from `GET /api/v1/artifacts/{artifactId}/download`. Download also requires `read` and access to the instance. MCP omits cookie values. The server encrypts stored files. Treat the downloaded file as a credential. See the [runtime guide](docs/browser-runtime.md#自动导出-cookie) for SDK usage, site access and import validation.

<details>
<summary>Automation mode example · Open a page and extract its main heading</summary>

This `jobs_submit` example uses a CSS selector. First verify that `browserMode` is `automation`. Replace both sample IDs with the values returned by the service.

```json
{
  "name": "jobs_submit",
  "arguments": {
    "profileId": "cf_00000000-0000-4000-8000-000000000001",
    "steps": [
      { "action": "goto", "url": "https://example.com" },
      { "action": "extractText", "locator": { "css": "h1" } }
    ],
    "timeoutMs": 60000
  }
}
```

Query progress and results using the returned `jobId`.

```json
{
  "name": "jobs_get",
  "arguments": {
    "jobId": "job_00000000-0000-4000-8000-000000000002"
  }
}
```

To require a manual sign-in confirmation, set `expectedAccountId` on tools that support it. Use the matching `accounts[].id` from the instance. The directory's `googleBinding.accountId` is a different ID. Without confirmation the job waits for human attention. The service does not visit the site to verify the current identity.

</details>

### Common operations

| Task | MCP tools |
| --- | --- |
| Inspect, start or stop an instance | `profiles_list`, `profiles_get`, `profiles_start`, `profiles_stop` |
| Manage tabs | `browser_pages_list`, `browser_page_open`, `browser_navigate`, `browser_page_switch`, `browser_page_close` |
| Import a session or make a full backup | `cookies_import`, `storage_state_import`, `profiles_backup` |
| Read a page or act with a local model | `vision_read`, `vision_run` |
| Observe or control from an external client | `desktop_observe`, `desktop_control_open`, `desktop_step`, `desktop_control_close` |
| Use locators or capture a page | `browser_click`, `browser_fill`, `browser_extract`, `browser_screenshot` |
| Submit, inspect or resume a job | `jobs_submit`, `jobs_get`, `jobs_resume` |
| Start or end a manual session | `manual_session_open`, `manual_session_close` |

Submitted jobs can continue after MCP disconnects. Check the page before repeating any action with an `outcome_unknown` result. Bearer authentication is intended for localhost and explicitly authorized LAN or WireGuard clients. Full public OAuth is unavailable. See the [MCP guide](docs/mcp.md) for permissions and client examples.

## Install the Chrome Fleet Skill

The [`chrome-fleet` Skill](skills/chrome-fleet/SKILL.md) covers initial deployment, MCP setup and daily account-specific browser tasks in one workflow. It supports **Codex and Claude Code** on Linux, macOS, WSL and native Windows clients. macOS and Windows clients connect to a Linux service over SSH.

Prepare **Python 3.10+** and the relevant AI client's CLI. Remote use also requires OpenSSH, configured SSH keys and verified host keys. The client does not need Node.js.

Run the installer from the source checkout. Choose `codex`, `claude` or `both`.

```bash
python3 skills/chrome-fleet/scripts/fleet_skill.py install --client codex
```

Use the **installed copy** for setup so that MCP configuration does not depend on your source checkout. On a local Linux host, use this command to connect Codex to a running service.

```bash
python3 ~/.agents/skills/chrome-fleet/scripts/fleet_skill.py setup --client codex --target local
```

For Claude Code on a remote host, replace `fleet-host` with your SSH host alias.

```bash
python3 skills/chrome-fleet/scripts/fleet_skill.py install --client claude
python3 ~/.claude/skills/chrome-fleet/scripts/fleet_skill.py setup --client claude --target ssh --ssh-host fleet-host
```

On native Windows, install with `py -3` from the source checkout in PowerShell, then run the installed copy.

```powershell
py -3 .\skills\chrome-fleet\scripts\fleet_skill.py install --client codex
py -3 "$HOME\.agents\skills\chrome-fleet\scripts\fleet_skill.py" setup --client codex --target ssh --ssh-host fleet-host
```

`setup` first detects and reuses an existing service. Fresh deployments support Ubuntu 22.04/24.04/26.04 LTS and Debian 12/13 on amd64, with systemd, rootful Docker and root or non-interactive sudo access. Setup installs missing dependencies, uses a pinned service commit and validates the runtime with a temporary empty Chrome profile. It does not initialize, upgrade or restart an existing service.

MCP is registered for your current user, preserving other server configurations. Follow the output to reload the client session before use. Windows and WSL require separate registrations. Connection metadata is stored under `~/.chrome-fleet/skill/` without token values. SSH connections use existing server-side credentials, defaulting to the same administrator identity as the management interface.

After reloading the client, try [selecting a browser by account](#select-a-browser-by-account) on the new service.

Check that the instance is running regular Chrome (VNC) before manual sign-in or verification. Use the same platform credentials in the dashboard and MCP to share a manual session. These commands diagnose a connection or open the dashboard.

```bash
python3 ~/.agents/skills/chrome-fleet/scripts/fleet_skill.py doctor --name chrome-fleet
python3 ~/.agents/skills/chrome-fleet/scripts/fleet_skill.py desktop --name chrome-fleet
```

For SSH targets, `desktop` keeps a forwarding connection open in the foreground. Ctrl+C closes only that tunnel. `doctor` performs diagnostics by default. Add `--runtime` explicitly to create a temporary empty browser for validation. See [Skill setup](skills/chrome-fleet/references/setup.md), [Account-specific browser tasks](skills/chrome-fleet/references/usage.md) and [Troubleshooting](skills/chrome-fleet/references/troubleshooting.md) for parameters and workflows.

## Stack and architecture

Chrome Fleet is designed for self-hosting on a single Linux machine. The dashboard, REST API and MCP share account permissions and a persistent task queue.

| Layer | Technology | Responsibility |
| --- | --- | --- |
| Dashboard | React 19 · Vite 7 · TypeScript 5.9 | Accounts, instances, remote desktops and tasks |
| Control service | Node.js 24 LTS · Fastify 5 | Authentication, instance authorization, task orchestration and update scheduling |
| AI integration | MCP SDK 1.32 · Streamable HTTP / stdio | 43 tools using the same REST permissions and queue |
| Browser and desktop | Chrome · MV3 · Native Messaging · noVNC | Regular Chrome desktops, cookies and tabs. Automation mode uses a private CDP pipe |
| Vision | X11 · Ollama | Observe and interact with approved origins using a limited set of actions |
| Persistence | SQLite WAL · AES-256-GCM | Task state, account directory, encrypted credentials and backups |
| Runtime and isolation | Docker Compose · Linux x86_64 | Instance lifecycle, separate user directories and network rules |

```mermaid
flowchart LR
  UI[Web / REST] --> Control[Control Plane]
  AI[AI / MCP] --> Control
  Control --> Runner --> Docker[Docker Engine]
  Control <--> Agent[Browser Agent]
  Agent <-->|Native Messaging| Extension[Signed MV3]
  Agent <-->|Private CDP| Automation[Automation mode]
  Agent <-->|X11| Desktop[Desktop]
  Control <-->|Local vision| Model[Ollama]
```

Production images exclude Playwright, Puppeteer and both core packages. Playwright is a development dependency for tests and documentation captures. See [Architecture and versions](docs/architecture.md) for component relationships, pinned dependencies and the data layout.

## Documentation

The detailed operational guides linked below are currently in Chinese. The Skill's main instructions are in English, with additional setup and usage references in Chinese.

| Document | Contents |
| --- | --- |
| [Deployment and operations](docs/operations.md) | Installation, remote access, HTTPS, proxy networking, clipboard support and troubleshooting |
| [MCP guide](docs/mcp.md) | HTTP connections, authentication, tool permissions, client code and stdio |
| [Chrome Fleet Skill](skills/chrome-fleet/SKILL.md) | Codex / Claude Code installation, service deployment and connection, account selection and human takeover |
| [REST API and TypeScript SDK](docs/api.md) | APIs, asynchronous tasks, idempotency and code examples |
| [Browser runtime and vision](docs/browser-runtime.md) | Cookie exports, extension permissions, local models and external desktop access |
| [Account login and session recovery](docs/session-recovery.md) | Manual login, account confirmation, cookies, website storage and full snapshots |
| [Architecture and versions](docs/architecture.md) | Components, data directories, pinned dependencies and runtime behavior |
| [Runtime migration and release](docs/browser-runtime-migration-plan.md#交付记录) | Six delivery stages, model checks and production dependencies |
| [Validation records](docs/validation.md) / [UI validation](docs/validation-ui.md) | Completed checks, acceptance records and current limitations |
| [Project logo](docs/images/brand/logo.svg) / [Product banner](docs/images/brand/hero.en.svg) | SVG brand assets matching the management interface |

<details>
<summary>Local development and documentation maintenance</summary>

Local development uses Node.js 24. See the lockfile and architecture guide for dependency versions.

```bash
npm ci
npm run build
npm run check
npm test
```

Initialize runtime data and prepare the Runner and browser image before starting the control service with `npm run dev`. For frontend development, run `npm run dev -w @chrome-fleet/web`.

The Skill uses the Python standard library. Run its isolated tests without starting Docker, connecting real accounts or installing AI clients.

```bash
python3 -W error::ResourceWarning -m unittest discover -s skills/chrome-fleet/tests -v
```

GitHub Actions runs client helper checks on Linux, macOS and Windows. Actual service deployment and Chrome runtime validation require separate, dedicated Ubuntu/Debian hosts.

Regenerate all 12 scenes in both languages with these commands. The script serves the local build with read-only synthetic data and requires no running Fleet service.

```bash
npm run build -w @chrome-fleet/web
node scripts/capture-readme-screenshots.mjs
```

The script needs Chromium, its system dependencies and fonts that support Chinese. Run `npx playwright install chromium` or point `FLEET_QA_CHROME` at an existing Chrome executable.

The script generates Chinese screenshots under `docs/images/screenshots/` and English documentation previews under `docs/images/screenshots/en/`. English labels are for the documentation. The dashboard ships in Chinese. The script checks sample emails, empty passwords, tool count and translated labels before saving all 24 images. The report is at `.tools/readme-screenshots-report.json`.

See [BUILD_PROMPT.md](BUILD_PROMPT.md) for the original requirements.

</details>

## License and third-party notices

This project is licensed under the [Apache License 2.0](LICENSE), with copyright notices in [NOTICE](NOTICE). It permits commercial use, modification and distribution, and includes an express patent grant. Redistribution requires preserving the license and applicable notices and identifying modified files.

Third-party dependencies and assets retain their own licenses and copyright notices.

- [MCP logo: MIT license and source](apps/web/public/notices/mcp-logo.txt).
- [DejaVu Sans Mono: Bitstream Vera / DejaVu license](apps/web/public/fonts/dejavu-sans-mono.LICENSE.txt).

Google Chrome, noVNC and other third-party components are governed by their respective licenses.
