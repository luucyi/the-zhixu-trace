# the-zhixu-tace
这是我在GitHub上创建的第一个仓库，用于学习。
# 知序 Trace

知序把课程资料、文献和想法整理成可检索、可查证的个人知识空间。上传资料后，可以从搜索结果回到指定版本的原文，把摘录和自己的想法一起保存为笔记。

## Windows 本机启动

前端在 Windows 上用 Node.js 运行，后端的 Python 环境、PostgreSQL、Redis、Celery Worker 和任务投递进程由 Docker 管理。按以下顺序操作即可使用关键词检索、引用和笔记。需要语义检索或生成式问答时，再按下文配置 Ollama。

### 1. 确认运行环境

打开 Docker Desktop，选择 Linux 容器并等待引擎就绪。打开 PowerShell，进入含有本 README、`frontend` 和 `backend` 的目录。本机路径如下，复制到其他电脑时替换成实际路径。

```powershell
Set-Location '你的文件夹位置'
node --version
npm.cmd --version
docker info --format '{{.OSType}}'
docker compose version
docker buildx version
```

- Node.js 请使用 **22.13.0 或更高的兼容版本**，例如 Node.js 22.13+ 或 24.x。这个下限同时考虑了项目锁定的 Vite 和 PDF 阅读器依赖。[前端依赖锁](frontend/package-lock.json)
- Docker 检查应分别显示 `linux`、Compose 版本和 Buildx 版本。启动脚本调用 `docker compose`，镜像构建使用 BuildKit。若 PowerShell 找不到 `docker` 或提示缺少子命令，先看下方“启动排错”。[Docker Desktop Windows 安装说明](https://docs.docker.com/desktop/setup/install/windows-install/) · [Compose 安装说明](https://docs.docker.com/compose/install/)
- 第一次安装前端依赖和构建后端需要能访问 npm、容器镜像和 Python 包源。后端依赖安装在镜像内的 `/opt/venv`，日常启动在 PowerShell 中完成。

### 2. 选择本地配置

第一次在本机体验，可直接用默认值并跳到第 3 步。需要固定端口、调整上传限制或接入模型时，从根目录运行下面的命令生成本地配置。已有配置会保留。

```powershell
if (!(Test-Path .\backend\.env)) { Copy-Item .\backend\.env.example .\backend\.env }
if (!(Test-Path .\frontend\.env.local)) { Copy-Item .\frontend\.env.example .\frontend\.env.local }
```

| 文件                  | 常用配置及含义                                               |
| --------------------- | ------------------------------------------------------------ |
| `backend/.env`        | `TRACE_API_PORT=8000` 为 Windows 访问 API 的端口。每个文件的上传上限由 `TRACE_UPLOAD_MB=25` 控制，PDF 页数上限由 `TRACE_MAX_PAGES=300` 控制。 |
| `backend/.env`        | `TRACE_DB_PASSWORD` 用于项目数据库，已有数据卷时应沿用初始化时的密码。浏览器用户在工作台自行注册。 |
| `backend/.env`        | 本机 HTTP 使用 `TRACE_SECURE_COOKIE=false`。默认 `TRACE_ORIGINS` 包含 `http://127.0.0.1:5173` 和 `http://localhost:5173`。若固定了其他前端端口，将实际浏览器来源也加入该逗号分隔列表。 |
| `frontend/.env.local` | `VITE_API_BASE_URL=/api/v1` 是浏览器请求路径。`TRACE_API_PROXY_TARGET=http://127.0.0.1:8000` 是 Vite 转发目标，填写 API 的主机和端口即可。 |

例如，8000 端口已被占用时，在 `backend/.env` 写入 `TRACE_API_PORT=8010`，在 `frontend/.env.local` 写入 `TRACE_API_PROXY_TARGET=http://127.0.0.1:8010`。下文健康检查和 Swagger 地址的端口也改为 8010。修改后端配置后重新执行 `up`，修改前端配置后重启 Vite。[后端模板](backend/.env.example) · [前端模板](frontend/.env.example)

### 3. 启动后端并检查就绪状态

```powershell
.\backend\env.ps1 up
.\backend\env.ps1 status
Invoke-RestMethod 'http://127.0.0.1:8000/health/ready'
```

`up` 会构建项目镜像、启动 PostgreSQL 和 Redis、运行数据库迁移，再启动 API、Worker 和 dispatcher。命令返回后容器在后台运行。状态列表中，`db`、`redis`、`backend` 应为 healthy，`worker` 和 `dispatcher` 应在运行；一次性迁移容器 `migrate` 显示 `Exited (0)` 表示迁移成功。当前代码的就绪响应应包含 `status = ok` 和 `migration = 0003_metadata_notes`。

### 4. 启动前端并完成首次验证

```powershell
npm.cmd --prefix .\frontend ci
npm.cmd --prefix .\frontend run dev
```

`ci` 根据锁文件安装依赖，首次搭建或更新锁文件后执行即可。`run dev` 会先准备 PDF 阅读资源，再启动 Vite。保留这个终端，打开它显示的 Local 地址，默认是 **http://127.0.0.1:5173**。选择「创建账户」后，上传下文的示例 Markdown，等待状态变为「可检索」，再搜索“知识来源”。这一操作同时检查前端代理、会话、文件存储、任务投递、Worker 和检索接口。

| 本机入口                                           | 用途                                          |
| -------------------------------------------------- | --------------------------------------------- |
| [前端工作台](http://127.0.0.1:5173)                | 登录、整理资料、检索和写笔记，默认端口为 5173 |
| [交互式 API 文档](http://127.0.0.1:8000/docs)      | 在 Swagger UI 中查看并调用接口                |
| [OpenAPI JSON](http://127.0.0.1:8000/openapi.json) | 查询请求字段、响应结构和分页参数              |
| [后端就绪检查](http://127.0.0.1:8000/health/ready) | 检查数据库迁移和队列是否就绪                  |

### 日常启停

结束使用时，在 Vite 终端按 `Ctrl+C`，然后从根目录执行 `.\backend\env.ps1 stop`。数据库、上传文件和队列保存在项目具名卷中。下次先打开 Docker Desktop，再执行 `.\backend\env.ps1 up` 和 `npm.cmd --prefix .\frontend run dev`。

### 启动排错

| 现象                                                   | 检查与处理                                                   |
| ------------------------------------------------------ | ------------------------------------------------------------ |
| 找不到 `docker`                                        | 若已安装 Docker Desktop，检查下方两个常见位置，并将实际存在的目录加入当前 PowerShell 的 PATH。重新执行第 1 步。 |
| 出现 `dockerDesktopLinuxEngine` 或无法连接 Docker API  | 打开 Docker Desktop，等待引擎启动。先确认 `docker info --format '{{.OSType}}'` 返回 `linux`，再启动后端。 |
| 出现 `unknown command: docker compose` 或找不到 Buildx | 用 `Get-Command docker -All` 检查当前调用的是哪个 CLI。若 Docker Desktop 自带的 CLI 仍缺组件，通过 Docker Desktop 安装程序修复或更新 Compose、Buildx 后重新检查。已有本项目容器时，可用下方恢复方式。 |
| `up` 失败或就绪接口返回 503                            | 运行 `.\backend\env.ps1 status`。数据库或迁移异常时执行 `docker compose -f .\backend\compose.yaml logs --tail 80 db migrate`；API、Worker、投递进程的日志用 `.\backend\env.ps1 logs` 查看。 |
| 页面可打开，登录或上传请求失败                         | 先从 PowerShell 访问就绪接口，再核对前端代理目标及浏览器端口。登录和后续访问沿用同一主机名。 |
| 上传一直排队，但就绪检查为 `ok`                        | 就绪接口检查数据库和 Redis。用 `.\backend\env.ps1 status` 确认 dispatcher 和 worker 正在运行，再执行 `docker compose -f .\backend\compose.yaml exec worker celery -A app.worker:celery inspect ping`，应能看到 `pong`。 |

若 Docker 已安装但 CLI 未加入 PATH，可在当前 PowerShell 中运行：

```powershell
$dockerBins = @(
    "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin"
    "$env:ProgramFiles\Docker\Docker\resources\bin"
)
$dockerBin = $dockerBins | Where-Object { Test-Path (Join-Path $_ 'docker.exe') } | Select-Object -First 1
if ($dockerBin) { $env:Path = "$dockerBin;$env:Path" }
```

**已建好环境，仅需恢复原容器时**，先运行 `docker ps -a --filter name=aistool-backend-env` 核对容器名。若下列五个容器均已存在，且代码、数据库版本和配置与上次成功运行时一致，即使暂时缺 Compose，也可按顺序恢复。先启动数据库和 Redis，用 `docker ps` 确认两者 healthy 后，再执行第二行。随后检查就绪接口并按第 4 步启动前端。

```powershell
docker start aistool-backend-env-db-1 aistool-backend-env-redis-1
docker start aistool-backend-env-backend-1 aistool-backend-env-worker-1 aistool-backend-env-dispatcher-1
```

首次搭建、应用新的环境变量或升级数据库时，使用第 3 步的 Compose 流程，以完成镜像构建、容器配置更新及迁移。

## 从上传资料到保存笔记

1. **登录个人空间。** 注册时填写邮箱和至少 10 个字符的密码。已有账户可直接登录。
2. **上传资料。** 在「添加资料」选择 PDF、Markdown 或 UTF-8 TXT。可用[示例 Markdown](frontend/tests/fixtures/学习资料示例.md) 和[示例 PDF](frontend/tests/fixtures/trace-sample.pdf) 体验。上传窗口会显示后台解析和索引进度。
3. **检索并核对原文。** 当 Markdown 显示「可检索」时，搜索“知识来源”。打开第 3 段的「查看引用」，可以看到摘录和上下文。点击「定位到原文」，阅读器会打开对应版本并高亮该段。PDF 也可切换到原始页面核对。
4. **保存笔记。** 在引用侧栏选择「保存到笔记」，填写标题和自己的想法。编辑器支持 Markdown 预览、自动保存和修订冲突提示。也可以在阅读器中选中文字做批注，或给已有笔记关联资料中的一页或一段。
5. **再次查证。** 刷新或重新登录后，在「想法与笔记」打开笔记，即可沿引用回到同一处原文。保存的笔记正文也能通过检索找回。

## 前后端与数据

前端位于 `frontend/`，使用 React、TypeScript、Vite 和 TanStack Query 构建深色工作台。后端位于 `backend/`，FastAPI 处理会话、空间权限和资源读写，PostgreSQL 17 与 pgvector 保存数据和检索索引。任务投递进程经 Redis 将解析、索引、问答和导出任务交给 Linux 容器中的 Celery Worker。数据库、原文件和队列分别使用项目专用持久卷。

| 功能       | 数据约定                                                     |
| ---------- | ------------------------------------------------------------ |
| 空间与分类 | 注册时创建个人空间。资料、原件下载、笔记、历史回答、引用、作业事件和导出均按当前账户的空间成员权限访问。资料可归入多个课程、专题或标签，可编辑标题、作者、星标及归档状态。 |
| 上传与解析 | 默认每文件上限为 25 MB，每个 PDF 上限为 300 页。同空间内按 SHA-256 去重。上传、提问和导出支持 `Idempotency-Key`，重试同一请求可取回已有作业。扫描件缺少可提取文字时标记为 `needs_ocr`，部分页面缺少文字时标记为 `partial`。 |
| 版本与定位 | 支持上传新版本、按版本重新解析和下载原件。原文块与索引在同一事务中发布，新版解析失败时继续使用上次成功的索引。引用固定文档版本、解析批次、原文块和字符区间。服务端的物理页索引和段落序号从 0 开始，界面从 1 开始显示，字符区间按 Unicode 码点左闭右开。详见[阅读定位约定](frontend/src/features/reader/README.md)。 |
| 检索与问答 | 中文分词配合 PostgreSQL 全文检索，后端支持按专题、标签、作者、时间、文件类型及指定资料筛选。检索结果区分资料与个人笔记。问答从所选范围内的资料提取证据，模型结论须携带本次证据编号及匹配的摘录。校验失败时可修复一次，证据不足时返回 `insufficient`。可打开上下文判断原文对结论的支持程度。 |
| 笔记与批注 | 保存 Markdown 正文、修订历史、笔记间关联和原文批注。更新时提交上次读取的 `revision`，并发修订冲突返回 HTTP 409。 |
| 作业与事件 | PostgreSQL 保存作业及事件。投递进程补发待处理任务，Worker 使用租约避免重复发布。服务端事件流（SSE）接受 `Last-Event-ID` 以便续传，结论事件携带消息和结论 ID。 |
| 导出与删除 | 「设置与数据」可导出空间 ZIP，含各版本原文件、来源块、Markdown 笔记、分类、问答和引用清单。下载需要登录，有效期为 24 小时。删除资料后立即隐藏原件、摘录及相关结论，并使旧导出失效。Worker 随后清理文件及索引，保留用户撰写的笔记并标记失效来源。 |

显示偏好保存在当前浏览器。旧版工作台的 IndexedDB 资料可在原来使用的浏览器和地址中，通过登录页或设置页的「导出旧版浏览器资料」单独下载。

## 用 API 走通同一流程

下表中的路径均以 `/api/v1` 为前缀。`{w}` 是空间 ID。浏览器使用 HttpOnly 会话 Cookie。写请求和 POST 检索还需要 `X-CSRF-Token`，在 Swagger UI 可点击 **Authorize** 填入登录或注册返回的 `csrf_token`。

| 步骤               | 接口与返回值                                                 |
| ------------------ | ------------------------------------------------------------ |
| 建立会话           | `POST /auth/register` 返回个人空间的 `workspace.id`。已有账户使用 `POST /auth/login`，再用 `GET /workspaces` 取得空间 ID。`GET /auth/me` 可读取当前会话与 CSRF 令牌。 |
| 上传并等待索引     | 将文件以 `multipart/form-data` 提交至 `POST /workspaces/{w}/documents`。HTTP 202 响应包含 `document_id`、`version_id`、`extraction_id` 和 `job_id`。用 `GET /jobs/{job_id}` 查看作业进度。 |
| 检索与查看原文     | 对已建好索引的资料调用 `POST /workspaces/{w}/search`，请求体示例见下方。用命中的 `block_id` 调用 `GET /source-blocks/{block_id}` 核对整页或整段原文。原文件接口 `GET /document-versions/{version_id}/content` 支持 HTTP Range。 |
| 固定引用并保存笔记 | 向 `POST /workspaces/{w}/citations` 提交 `block_id`、`start_offset`、`end_offset` 和可选的逐字 `quote`。在 `POST /workspaces/{w}/notes` 中提交标题、正文及 `citation_ids`。之后可用 `GET /notes/{id}` 读回笔记，再用 `GET /citations/{id}` 核对引用。 |
| 基于资料提问       | 向 `POST /workspaces/{w}/questions` 提交 `{"question":"知识来源"}`。作业完成后，通过 `GET /messages/{id}` 读取结论、摘录及可单独打开的引用。 |

```json
{
  "query": "知识来源",
  "scope": { "include_notes": true },
  "limit": 10
}
```

Vite 在开发与构建预览时将同源的 `/api` 转发至后端。自行跨端口调用 API 时，前后端应使用同一主机名，例如 `127.0.0.1`，并使用 `credentials: "include"` 携带 Cookie。服务端错误包含 `code`、`message`、`request_id`。

## 配置与可选模型

默认配置使用关键词检索。有依据时，问答以 `extractive` 模式返回资料原文。没有足够依据时返回 `insufficient`。需要向量检索或生成回答时，可接入已有 Ollama 服务。

1. 在模型所在主机启动 Ollama，用 `ollama list` 查看已安装的模型名称和标签。

2. 编辑 `backend/.env`。下例假设 Ollama 运行在 Windows 宿主机，且已监听 Docker 可达的接口。将占位值替换为实际名称；只需要一种能力时，另一项留空。向量模型会接收资料片段，生成模型会接收问题及候选证据。

   ```dotenv
   TRACE_OLLAMA_URL=http://host.docker.internal:11434
   TRACE_EMBEDDING_MODEL=<已安装的向量模型名>
   TRACE_CHAT_MODEL=<已安装的对话模型名>
   TRACE_DAILY_MODEL_CALLS=300
   ```

3. 从项目根目录执行 `.\backend\env.ps1 up` 应用配置。若宿主机能访问模型但任务提示不可用，可以从 API 容器检查它实际配置的地址。下列命令成功时输出模型列表，连接失败时先检查监听地址、端口及主机防火墙。

   ```powershell
   docker compose -f .\backend\compose.yaml exec backend python -c "import os, urllib.request; url=os.environ['TRACE_OLLAMA_URL'].rstrip('/')+'/api/tags'; print(urllib.request.urlopen(url, timeout=5).read().decode())"
   ```

4. 上传一份新资料，或在阅读页选择已有资料版本并点击「重新解析所选版本」，等待索引完成后检索其中的文字。界面显示「混合检索」时，表示本次查询有向量候选参与。切换向量模型后，可以同样方式重建相应版本的向量。

默认每个空间每个 UTC 日最多调用模型 300 次。模型服务中断或达到额度时仍可使用关键词检索与原文摘录。语义检索与生成回答的效果取决于所选模型和资料。[Ollama 向量接口](https://docs.ollama.com/api/embed) · [Ollama 结构化输出](https://docs.ollama.com/capabilities/structured-outputs)

## 测试、构建与维护

检索与提问共享专题、资料类型、作者和添加时间筛选，条件保存在 URL 中。添加时间按浏览器所在时区解释。资料编辑中的“文件日期”取自 PDF 的创建日期，或 TXT/Markdown 开头显式标注的日期。阅读页可上传新版本，也可选择任一已有版本重新解析。手工校正过的元信息会保留。

笔记支持假设、待验证观点、自定义标签和每个最多 8 MiB 的附件。附件继承笔记权限，随笔记导出。账户设置中修改密码后，所有既有会话失效。作业进度和问答阶段通过 SSE 更新，浏览器断线后使用事件编号续传，事件流持续不可用时通过作业接口读取状态。

```powershell
npm.cmd --prefix .\frontend test          # 前端测试
npm.cmd --prefix .\frontend run build     # TypeScript 检查与生产构建，输出到 frontend/dist/
npm.cmd --prefix .\frontend run preview   # 本机预览已构建的前端

.\backend\env.ps1 check         # 检查 Linux 环境、独立虚拟环境、17 项基础依赖及 pip check
.\backend\env.ps1 test          # 离线环境、解析与引用校验测试
.\backend\env.ps1 integration   # 使用临时数据库、Redis、Worker 和实际 HTTP 接口联调
```

后端联调脚本每次创建独立的 Compose 项目，结束后清理本轮容器、网络和卷。测试涵盖跨账户隔离、重复上传、PDF 页码与 Unicode 偏移、损坏版本回退、作业恢复、修订冲突、SSE 续传和删除后的访问与导出失效。可选模型协议使用本地测试服务验证，向量排序使用真实 pgvector。

```powershell
.\backend\env.ps1 status    # 查看项目容器状态
.\backend\env.ps1 logs      # 查看 API、Worker 和投递进程最近 80 行日志
.\backend\env.ps1 shell     # 打开使用 /opt/venv 的 Linux 容器终端
.\backend\env.ps1 stop      # 停止后端并保留持久卷
```

再次运行 `.\backend\env.ps1 up` 可恢复后端或重新构建修改后的代码。Python 基础镜像和依赖哈希已锁定。[依赖清单](backend/pyproject.toml) 声明了 15 项运行依赖和 2 项测试依赖。调整依赖后依次运行 `.\backend\env.ps1 lock`、`.\backend\env.ps1 build` 和测试。相关文件包括 [uv 锁文件](backend/uv.lock)、[Python 安装锁文件](backend/requirements.lock) 和[环境检查记录](backend/reports/environment.json)。

本配置用于本机开发。部署静态产物时，需要将 `/api` 转发到后端，并将前端页面路由回退到 `index.html`。正式上线还需验证 HTTPS 同源部署、持久卷备份恢复以及目标容量下的性能。

## 联调验收记录

### 检索基线与耗时

仓库收录 50 个公开的中文学习问题，问题标题保留原文，多数为中英混合。每题的已采纳回答作为一个已知相关来源，每篇回答单独入库，文件名只含来源编号。数据文件保留每个问题和回答的作者、原帖地址及许可；回答已从 HTML 转为纯文本。[评估集](backend/evaluation/chinese-language.json) · [来源社区](https://chinese.stackexchange.com/) · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)

在独立测试栈的 API 容器内，从 `/workspace` 运行以下命令。脚本每次创建新的测试账户和空间，通过 HTTP 上传全部资料，等待索引完成，再串行查询。[评估脚本](backend/scripts/evaluate_search.py)

```sh
python scripts/evaluate_search.py --api http://127.0.0.1:8000/api/v1/
```

2026-11-29，本机 Linux 容器、PostgreSQL、Redis、单客户端、无向量模型条件下，关键词检索在 50 题中有 17 题的前五条片段命中已知相关来源，宏平均 **Recall@5 为 0.34**。HTTP 往返耗时的最近秩 **P95 为 15.40 ms**，本次样本低于初始目标 2 秒。该基线覆盖公开问答语料；个人资料、大库并发、无答案、多来源冲突及模型时延需分别评估。

替换语料可传 `--dataset 文件.json`，沿用示例中的 `documents` 和 `questions`。每题可标注多个相关资料 ID；相同来源的多个命中片段只计一次。无相关来源的题单独统计。API 日志记录请求标识、路由、状态、错误码和耗时，响应头 `Server-Timing` 给出服务端响应时间。作业事件中的 `elapsed_ms` 从入队开始计时，包含排队时间。以下 SQL 汇总已成功问答的首条已校验结论落库和完成时间，单位为毫秒；两者均为服务端里程碑。

```sql
WITH timings AS (
    SELECT j.id,
           min((e.data->>'elapsed_ms')::numeric) FILTER (WHERE e.event='claim') AS first_claim,
           max((e.data->>'elapsed_ms')::numeric) FILTER (WHERE e.event='completed') AS completed
    FROM jobs j JOIN job_events e ON e.job_id=j.id
    WHERE j.kind='question' AND j.status='succeeded' AND e.data ? 'elapsed_ms'
    GROUP BY j.id
)
SELECT count(first_claim) AS with_claim, count(completed) AS completed_jobs,
       percentile_disc(0.95) WITHIN GROUP (ORDER BY first_claim) AS first_claim_p95_ms,
       percentile_disc(0.95) WITHIN GROUP (ORDER BY completed) AS completed_p95_ms
FROM timings;
```

### 早期联调记录

2026-11-28 本机验收通过前端 18 项测试、前端生产构建及后端 21 项测试。后端测试中有 8 项使用实际 PostgreSQL、Redis 与 Linux Worker。开发库迁移版本为 `0002_request_keys`，就绪检查返回 `ok`，Worker 经 Redis 返回 `pong`。

浏览器验收使用独立测试账户。上传示例 Markdown 和 PDF 后，以“知识来源”检索命中 Markdown 第 3 段。保存引用并编辑笔记后，刷新页面及退出再登录均能读回修改后的正文，引用仍定位并高亮同一版本的原文。PDF 原始页面、笔记正文检索和问答返回的原文摘录也已核对。

项目需求和设计取舍见[需求分析](知识资料检索与查证网站需求分析.md)与[初步架构设计](知识资料检索与查证网站初步架构设计.md)。
