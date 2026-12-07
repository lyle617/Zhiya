# 知芽 · Zhiya — Web 使用说明

面向小学一至六年级孩子与家长的 AI 家庭学习工作台。Web 版本 0.4.0，包名 `zhiya-web`。这是独立 Node.js 服务，使用账号密码登录，家庭学习资料按租户隔离；当前优先打磨单个家庭的日常学习效果。

## 本机启动

需要 Node.js >=22.19.0。以下命令从仓库根目录执行：

```sh
npm --prefix web ci
npm --prefix web exec -- playwright install chromium
cp web/.env.example web/.env.local
chmod 600 web/.env.local
```

在 `web/.env.local` 中填写自己的服务配置：

- `PUBLIC_ORIGIN`：浏览器实际访问的完整源地址，默认 `http://localhost:3004`。
- `SUB2API_BASE_URL`：兼容 OpenAI 的 Sub2API 网关地址；示例中的回环地址需要按实际部署修改。
- `SUB2API_MODEL`、`SUB2API_API_KEY`：主模型与密钥，负责批阅、出题、求助。
- `SUB2API_REVIEW_VERIFIER_MODEL`、`SUB2API_REVIEW_VERIFIER_API_KEY`：同一网关下独立复核模型与专用密钥。
- `MINIMAX_API_KEY`：可选，启用 MiniMax T2A 朗读；未设置时回退到设备语音。

```sh
PUBLIC_ORIGIN=http://localhost:3004 npm --prefix web start
```

打开 [http://localhost:3004](http://localhost:3004)。首次点击「创建家庭」，设置家庭名称、家长用户名和密码。家长密码至少 15 个字符。家长可在「家庭账号」中添加成员、重置密码及启停账号；孩子账号必须关联家庭中的学生。用户名全局唯一，不依赖邮箱服务。

Mac、iPad、手机和电脑都通过同一个站点登录。局域网使用时，将 `PUBLIC_ORIGIN` 改为服务器实际地址及端口，并用相同地址访问。停止新家庭注册时设置 `WEB_REGISTRATION=closed`；已有账号仍可登录。

## 日常学习流程

家长导入作业照片或 PDF，AI 先生成批阅草稿，再由家长核对并确认。AI 首读整页，待核对或验算矛盾的题才进入独立复核。复核请求保留原页与位置，不提供首读答案。仍待核对的题可以保存，补判前排除在错题和正确率之外。

孩子在「今天」可以选本册知识点自主练习、提交纸上作业或完成已发布短练。自主练习使用通过离线审校且支持在线作答的基础题库。选择、判断和填数题由服务端判定，孩子可以分级要提示或向 AI 讲解自己的想法。掌握记录区分独立完成与借助帮助的表现。

短练可选 3–6 题和多种题型。题库优先，合适原题不足时按教材、学习目标和已确认错因补题。候选题经过独立求解和教学检查，已知错误须修订；未覆盖的图形或结论需要核对。原题库保留原文原图。家长可以导出题目与答案 PDF，使用浏览器和设备的系统打印功能。

家长可以在设置中分别开启逐题反馈、自动短练和周报草稿，默认关闭。可验证的作答进入反馈流程，开放题、笔迹不清或结论冲突时交给家长核对。孩子可以提出异议和补拍。给孩子的 AI 周报留言必须由家长确认。

## 数据、配置与备份

- `web/data/accounts.sqlite`：家庭、口令哈希和会话摘要。
- `web/data/tenants/<家庭UUID>/library/`：试卷、作答、学生、练习、诊断和求助记录。
- `web/data/tenants/<家庭UUID>/config/ai.json`：历史家庭配置；启用服务端托管网关后不会覆盖托管配置。
- `web/data/master.key`：默认部署主密钥，文件权限为 0600；也可使用 `WEB_MASTER_KEY` 环境变量提供 32 字节的 Base64 密钥。

服务密钥只由服务端读取。明确配置的 Sub2API HTTP 地址可以访问本地网关，其他模型地址要求公共 HTTPS。AI 功能会把相关题面、作答或教材选页发送至配置的模型服务。

家长可以备份和恢复当前家庭的学习资料；恢复会使该家庭旧页面的内容快照及导出链接失效，需要刷新。账号、会话和部署密钥需由服务器另行备份。`master.key` 应与资料卷一起妥善保存，丢失后无法解密历史配置。

这些数据以及 `.env.local`、导入教材、附件和运行产物均被 Git 忽略。请把备份、配置副本与真实验收输出存放在仓库外或明确忽略的目录。

## 全局管理员

`/admin` 是独立于家庭家长的全局管理入口。管理员可以查看家庭和账号总览、管理账号及公共教材，普通家庭账号不能提升为管理员。

首次部署时可在私有环境文件中设置：

```dotenv
WEB_ADMIN_USERNAME=admin
WEB_ADMIN_PASSWORD=
WEB_ADMIN_NAME=超级管理员
```

请自行填写强密码后启动。引导只创建一次，不会在重启时重置既有密码。已有管理员可以在管理台修改密码、管理其他管理员和重置家庭账号密码。仓库不提供默认管理员密码。

## Docker 与 HTTPS 部署

在仓库根目录准备 `web/.env.local`，创建可由镜像内 `pwuser` 读写的宿主机数据目录，再执行：

```sh
cd web
WEB_HOST_DATA_DIR=/srv/zhiya/data PUBLIC_ORIGIN=https://study.example.com \
  docker compose --env-file .env.local up --build -d
```

容器只将 HTTP 端口映射到宿主机 loopback，前面需配置 Caddy/Nginx 等 HTTPS 反向代理。保留 `Host`，并让 `PUBLIC_ORIGIN` 与浏览器地址完全一致；该值参与 Host/Origin 检查及 Secure cookie 设置。

容器使用非 root 用户、Chromium sandbox 和随附的 seccomp 配置。`WEB_HOST_DATA_DIR` 挂载到容器 `/data`；目录须预先存在。数据卷的 `propagation: rslave` 应保留，才能在宿主机使用外部教材挂载时正常传入容器。容器内回环地址指向容器自身，模型网关地址必须从容器内可访问。

`WEB_PDF_CONCURRENCY` 控制在线 PDF/题图任务并发，默认 2。单进程使用 SQLite 与家庭文件存储；不要让多个服务器进程同时写同一个数据目录。长时间 AI 请求需要反向代理关闭响应缓冲并提供足够的读取超时。

## 导入与预处理教材

教材和练习册由部署者自行准备，仓库不分发教材 PDF 或页图。管理员可在管理台「公共教材」上传 PDF，家长可在设置中按学科、年级、书名或页内文字检索和翻页。

已有资料可以从仓库根目录导入；macOS 可用 Swift/Vision 为扫描页补充文字索引：

```sh
node web/scripts/import-textbook-library.cjs --archive-root /path/to/resources --data-dir /path/to/data
node web/scripts/import-textbook-library.cjs --data-dir /path/to/data --ocr-pages 10000 --ocr-workers 3
node web/scripts/import-textbook-library.cjs --data-dir /path/to/data --index-questions
node web/scripts/import-practice-materials.cjs --archive-root /path/to/resources --data-dir /path/to/data
node web/scripts/prepare-library-pages.cjs --data-dir /path/to/data
```

原件按内容哈希保存，新增版次独立保留。题级种子只写入当前书库实际存在且版次与哈希匹配的题目。预处理支持中断后重跑，已有页图时可加 `--index-only` 只重建候选页索引。家长在学生设置中选择实际数学教材版本、年级及册次；候选页匹配不能代替独立验题。

## 迁移数据

从仓库根目录生成私有快照，输出必须为新目录，并位于仓库外或忽略目录：

```sh
python3 web/scripts/snapshot-web-data.py --data-dir web/data --output web/artifacts/migration
```

工具生成逐文件 SHA-256 清单并检查 SQLite 副本。正式切换时暂停旧实例写入，完整复制配置、家庭资料、数据库及主密钥，核对后再启动新实例。模型网关和朗读服务的环境变量需另行配置。

## 验证

```sh
npm --prefix web test
npm --prefix web run test:primary-bank
npm --prefix web exec -- playwright install chromium webkit
npm --prefix web run test:browser
WEB_BROWSER=chromium npm --prefix web run test:browser
npm --prefix web run test:platform
node web/scripts/admin-acceptance.cjs
```

默认验证使用临时目录、合成家庭和受控模型响应，不自动读取真实 `.env.local`。真实模型验收必须显式提供服务端配置：

```sh
node web/scripts/verify-live-pi.cjs --env /absolute/path/to/service.env
node web/scripts/verify-live-practice.cjs --env /absolute/path/to/service.env
```

真实调用会使用配置的模型服务。部署验收脚本 `verify-deployed.cjs` 还需明确提供 `--origin`、`--manifest` 和 `--output`。清单含本次合成账号凭据，须保存在仓库外。

Promptfoo 真实题目评测同样只使用显式指定的配置：

```sh
SUN_PRACTICE_EVAL_ENV=/absolute/path/to/service.env PROMPTFOO_DISABLE_TELEMETRY=1 \
  npm exec --yes --package=promptfoo@0.126.0 -- promptfoo eval \
  -c web/scripts/practice-quality.promptfoo.yaml --no-cache -j 2 -o /tmp/practice-qa.json
```

更新题库后可运行 `python3 -B web/scripts/audit-primary-bank.py --write-self-study` 重建自主练习清单，再运行题库验证。

## 来源与许可

上游版本固定在 [sources.lock.json](../sources.lock.json)。项目沿用 exam2pdf 的 [PolyForm Noncommercial 1.0.0](LICENSE)，知识图谱和题库遵循 [CC BY-NC 4.0](vendor/cn-math-taxonomy/LICENSE)。修改及分发说明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。自行导入的教材与其他内容保留各自授权要求。
