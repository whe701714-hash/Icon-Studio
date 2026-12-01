# Icon Studio

给已有的界面图标集补画新图标。新应用位于 `docs/`，可使用 GitHub Pages 直接托管。

上传同套 SVG 或加载示例，确认风格参数后填写新图标的名称和用途。应用按关键词匹配 Kubai Icons 的线性或双色面性几何，按确认的参数绘制 SVG。预览支持 16、20、24、48 px 和深浅背景。参考文件在浏览器内处理。

首版支持线性和双色面性。几何来自 MIT 图标库，许可见 [KUBAI-LICENSE.txt](docs/KUBAI-LICENSE.txt)。样式表、渐变及复杂滤镜仅作近似判断。任意新造型、位图分析和动态 SVG 生成超出首版范围。

本地运行 `python -m http.server 8000 --directory docs`，访问 `http://localhost:8000/`。
