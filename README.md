# 知芽 · Zhiya

一、二年级语文和数学家庭短练。本地 Node.js 服务支持题库选题、AI 出题、逐题解析和打印。使用 Node.js 22.19 或更高版本及 npm。运行服务使用 Node 内置 SQLite 和标准库。

## 首次启动

在项目根目录运行：

```sh
npm ci
npm run init
npm test
npm start
```

浏览器访问 http://127.0.0.1:3216 。可用 `PORT` 调整端口。首次初始化安装随代码提供的自编示例题，涵盖两科、两个年级的上下册。可直接从示例中选题。再次启动保留当前题包与作答记录。Node 22 可能显示 SQLite 实验性 API 提示。

## 完整题包

从已有的受信任安装中取出 `data/packs/primary.json`。在新安装上执行：

```sh
npm run init -- --pack /path/to/primary.json
npm run pack:verify
npm test
npm start
```

导入会检查结构、版本、条目和 SHA-256 后原子替换当前题包。校验和用于发现损坏。服务启动时加载题包，更新后重启生效。题包包含练习、来源和教学信息。新机器只需这一个题包即可使用完整练习库。题包不携带原始教材、家庭记录或模型配置。

## 数据目录

默认根目录为项目的 `data/`，可用 `ZHIYA_DATA_DIR` 指定另一个位置。命令和服务应使用同一个目录。以下路径相对数据目录：

- `packs/primary.json` 保存当前题包。
- `practice.sqlite` 保存本机练习记录。备份时先停止服务或使用 SQLite 在线备份，保管好对应 WAL。
- `content.sqlite`、`sources/`、`primary/`、`textbook-library/`、`m0/` 用于离线加工与校对。
- `npm run report` 生成当前题包覆盖报告。

## 可选 AI 服务

在服务端设置 `SUB2API_BASE_URL`（含 API 版本前缀）、`SUB2API_MODEL`、`SUB2API_API_KEY`。复核可另设 `SUB2API_REVIEW_VERIFIER_MODEL` 和 `SUB2API_REVIEW_VERIFIER_API_KEY`。也可用 `ZHIYA_AI_CONFIG` 指定环境文件；未指定且没有服务地址时，启动入口会检查 `~/.config/zhiya/practice.env`。密钥文件只允许当前用户读取。未配置时题库模式仍可用。

## 可选离线构建

仅在需要重做完整题包且具备对应来源资料时运行。编译题包需要数据目录内的 `content.sqlite`、`primary/resources.js` 和 `sources` 中的 topics、zh1a、zh1b、chinese、zh2b 等固定版本源文件。已有这些文件时，直接运行 `npm run pack:build`。

从原件重建另需 Python 3.12、SQLite FTS5、curl 和 Poppler 的 pdftoppm，部分公开下载的备用路径使用 GitHub CLI。准备有权使用的 `textbook-library/catalog.sqlite`、`textbook-library/books/<sha256>.pdf`、`textbook-library/prepared-pages-v1/<sha256>/<页号>.png` 和对应校准材料。目录库需具备 books、pages、page_images、primary_material_pages 表。构建器会核验原件和页图的哈希。来源及版本见 tools/content 下的清单和脚本。运行：

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python tools/content/fetch.py
node tools/content/catalog.cjs
.venv/bin/python tools/content/build.py
.venv/bin/python tools/content/primary.py
.venv/bin/python tools/content/verify.py
npm run pack:build
npm run pack:verify
```

资源获取、校对和分发需按各自来源的许可执行。公开仓库只包含程序、自编示例、构建规则与来源元数据。
