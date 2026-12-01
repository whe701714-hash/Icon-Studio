# Icon Studio

给已有的界面图标集补画新图标。新应用位于 `docs/`，可使用 GitHub Pages 直接托管。

上传同套 SVG 或加载示例，确认风格参数后填写新图标的名称和用途。应用按关键词匹配 Kubai Icons 的线性或双色面性几何，按确认的参数绘制 SVG。预览支持 16、20、24、48 px 和深浅背景。参考文件在浏览器内处理。

首版支持线性和双色面性。几何来自 MIT 图标库，许可见 [KUBAI-LICENSE.txt](docs/KUBAI-LICENSE.txt)。样式表、渐变及复杂滤镜仅作近似判断。任意新造型、位图分析和动态 SVG 生成超出首版范围。

本地运行 `python -m http.server 8000 --directory docs`，访问 `http://localhost:8000/`。

## Kubai Skill 生成

安装 Codex CLI 和 kubai-icons Skill，完成 Codex 登录后，在仓库根目录运行 `node skill-server.mjs`，打开 `http://127.0.0.1:4189/`。将参考图和生成需求填写好，点击「用 Kubai Skill 生成」。参考图会由本机后端传给当前登录的 Codex 服务分析。

服务仅在本机监听。GitHub Pages 上的同名按钮也尝试连接本机服务。若浏览器阻止 Pages 访问本机，请使用服务提供的本地页面。可用 `ICON_STUDIO_SKILL_DIR` 指定 Skill 路径，`ICON_STUDIO_CODEX` 指定 Codex 可执行文件路径。Skill 文件读取与代理调用发生在本机，公开仓库保存 HTML、客户端与连接服务代码。

## 公网 Skill 服务

在能运行 Node.js 的 HTTPS 托管上以 `node skill-server.mjs` 启动。设置 `ICON_STUDIO_HOSTED=1`、`OPENAI_API_KEY`、`ICON_STUDIO_MODEL`（支持图片输入和结构化输出的模型）、`ICON_STUDIO_SKILL_DIR`（服务端私有安装的原版 Kubai Skill 路径）。使用托管平台的 Secret 配置，避免将密钥或 Skill 原文提交到公开仓库。

网页和后端同域托管时，页面会自动发现接口。前端继续使用 GitHub Pages 时，将 `docs/skill-service.json` 的 `endpoint` 设为已部署的 `https://<host>/api/kubai`，再发布 Pages。自定义网站域名可通过 `ICON_STUDIO_PUBLIC_ORIGIN` 加入允许来源。公开服务的访问配额可在托管平台配置。访客选择 Skill 生成时，参考图会传给配置的模型服务。
