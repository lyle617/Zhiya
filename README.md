# 知芽 · Zhiya

面向小学一至六年级孩子与家长的 AI 家庭学习工作台。

> 从作业批阅到针对性短练，让每一次练习都有收获。

An AI learning workspace for primary school children and parents, with homework review, targeted practice, and learning progress tracking.

知芽是独立 Node.js Web 服务，可在电脑、iPad 和手机浏览器中使用。家长和孩子通过各自的账号登录，家庭资料按租户隔离。当前重点是单个家庭的日常学习效果，优先数学。

## 主要功能

- **作业批阅**：导入作业照片或 PDF，AI 生成逐题批阅草稿，家长核对和确认；待核对题暂不进入错题及正确率统计。
- **针对性短练**：结合标准知识点、已确认错因与教材准备 3–6 题短练，支持看图题、在线作答及题目/答案 PDF。
- **练习质量检查**：题库优先，AI 补题经过独立求解与教学审核；未通过检查的题需要修订或人工核对。
- **孩子的学习入口**：自主练习、分级提示、向 AI 提问、说明自己的想法和错题再练，区分借助帮助与独立作答。
- **学情与成长**：查看知识点、先修关系和学习记录，生成家长周报草稿；给孩子的 AI 留言由家长确认。
- **家庭管理**：家长/孩子权限、多学生管理、资料备份恢复，以及独立的全局管理入口。

## 快速开始

需要 Node.js **>=22.19.0**。在仓库根目录执行：

```sh
npm --prefix web ci
npm --prefix web exec -- playwright install chromium
cp web/.env.example web/.env.local
chmod 600 web/.env.local
```

编辑 `web/.env.local`，设置自己的 Sub2API 地址、主模型与独立复核模型密钥，再启动：

```sh
PUBLIC_ORIGIN=http://localhost:3004 npm --prefix web start
```

打开 [http://localhost:3004](http://localhost:3004)，创建家庭和家长账号，再在「家庭账号」中添加关联学生的孩子账号。浏览器访问地址必须与 `PUBLIC_ORIGIN` 一致。

AI 调用在服务端通过 Pi AI SDK 接入兼容 OpenAI 的 Sub2API 网关，浏览器无需配置密钥。可选的朗读使用 MiniMax T2A；未配置时回退到设备语音。

局域网、Docker/HTTPS 部署、教材导入、管理员初始化和更多验证命令见 [Web 使用说明](web/README.md)。

## 数据与隐私

默认学习资料保存在 `web/data/`。家庭账号、会话、学生资料、作业图片、学习记录、教材原件和备份都属于部署者自己的数据。

本仓库只分发源码、测试、通用配置示例和附有来源与许可的基础题库。真实家庭资料、教材 PDF、密钥、本地配置、附件、部署记录和验收截图不随仓库分发。AI 批阅、求助和出题会按功能需要将相关题面或作答发送至部署者配置的模型服务。

请只在被 Git 忽略的环境文件中配置服务密钥。`web/data/master.key` 必须与家庭资料一起妥善备份，避免丢失后无法解密历史配置。

## 开发与验证

```sh
npm --prefix web test
npm --prefix web run test:primary-bank
npm --prefix web exec -- playwright install chromium webkit
npm --prefix web run test:browser
```

默认自动化验证使用临时目录、合成家庭和受控模型响应。真实模型测试需显式提供配置，可能产生模型服务费用。程序与 AI 检查不代表所有题型都已获得准确性保证，家长仍需核对。

## 来源与许可

知芽是基于 [exam2pdf](https://github.com/nerkeler/exam2pdf) 与 [cn-math-taxonomy](https://github.com/xiaoyang111222/cn-math-taxonomy) 构建的独立衍生项目。

- 项目沿用 exam2pdf 的 [PolyForm Noncommercial 1.0.0 许可证](web/LICENSE)。
- 数学知识图谱与题库遵循 [CC BY-NC 4.0](web/vendor/cn-math-taxonomy/LICENSE)。
- 上游来源、固定版本及许可证指纹见 [sources.lock.json](sources.lock.json)，复用与修改说明见 [第三方声明](web/THIRD_PARTY_NOTICES.md)。

请遵守非商业使用限制，以及自行导入教材和其他内容各自的授权条件。
