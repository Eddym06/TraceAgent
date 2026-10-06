# TraceAgent

[English](README.md) | 中文

TraceAgent 是基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的开源 agent harness（智能体框架）。

它构建于**一切皆插件**的架构之上，由 [Cordis](https://github.com/cordiverse/cordis) 驱动，其设计参见论文 [_A Programming Paradigm for Spatiotemporal Composability_](https://arxiv.org/abs/2608.25512)。

文档：计划在 `https://Eddym06.github.io/TraceAgent/` 发布 GitHub Pages 站点；在发布之前，请以[文档目录](docs/)为准。

## 开发者预览

TraceAgent 处于 _开发者预览_ 阶段，正在快速迭代。**未来将出现破坏兼容性的变更。**

运行本项目前，请阅读[安全说明](SAFETY.zh.md)。

<a id="run"></a>

## 运行

### 通过 `npm` 运行

安装 `Node.js`，然后运行：

```sh
npx @eddym06/traceagent web
```

该命令默认会在 `http://127.0.0.1:3080` 启动 Web UI，本机启动时还会用默认浏览器打开页面。通过 SSH 启动时只打印宿主机 URL，因为本地转发地址由 SSH 客户端或编辑器持有。传入 `--no-open` 可仅运行服务器而不打开浏览器。详见 [Web UI 指南](docs/user/guide/index.zh.md)。

<a id="run-from-source"></a>

### 从源码运行

如需从仓库源码运行：

```sh
git clone https://github.com/Eddym06/TraceAgent.git
cd TraceAgent
node install.mjs
pnpm traceagent web
```

`node install.mjs`（Windows 用 `install.cmd`，其他系统用 `./install.sh`）会准备 TraceAgent 所需的一切：检查 Node、获取 `pnpm`、安装依赖、构建项目，并把可选的辅助工具安装到 `~/.ta/tools`（用于读取 PDF 和 Office 文件的 markitdown，以及用于代码导航的 TypeScript 语言服务器）。不会全局安装任何东西，辅助工具安装失败只会产生警告。`node install.mjs --check` 只报告现状而不做任何更改；`--skip-tools`、`--skip-deps`、`--skip-build` 和 `--home <dir>` 可缩小范围。

如需手动执行：`pnpm install`、`pnpm run build`，然后 `pnpm traceagent web`。`pnpm traceagent web` 会直接使用已构建产物，不会重新构建。

如需开发 TraceAgent 本身，请改用 `pnpm traceagent dev`：一条命令即可启动服务并让所有产物保持最新。浏览器端的修改会让已打开的页面自动刷新，服务端的修改会重建对应的包并重启服务。没有构建产物时会先构建一次（`--rebuild` 强制重建，`--no-build` 跳过），其余参数传给 web 应用，输出会按系统语言使用西班牙语或英语（可用 `TRACEAGENT_LANG=es` 或 `en` 覆盖）。

TraceAgent 的数据（会话、设置、工具）保存在 `~/.ta`。设置 `TA_HOME` 可改用其他文件夹。

## 社区与支持

- 通过 [GitHub Discussions](https://github.com/Eddym06/TraceAgent/discussions) 提交反馈或 bug 报告。
- 为你的插件仓库添加 [`dsh-plugin`](https://github.com/topics/dsh-plugin) 话题，便于被发现。
- 欢迎加入 TraceAgent 企微群：扫码添加企微小助手并填写入群问卷，完成后小助手会邀请你入群。

<table>
  <thead>
    <tr>
      <th align="center">企微小助手</th>
      <th align="center">入群问卷</th>
      <th align="center">微信公众号</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="center"><img src="https://cdn.deepseek.com/harness/readme/community-wecom-assistant.png" alt="TraceAgent 企微小助手二维码" width="180" height="180"></td>
      <td align="center"><a href="https://trtgsjkv6r.feishu.cn/share/base/form/shrcnIt5twSVdLGD52KJBckGCgg"><img src="https://cdn.deepseek.com/harness/readme/community-wecom-survey.png" alt="TraceAgent 入群问卷二维码" width="180" height="180"></a></td>
      <td align="center"><img src="https://cdn.deepseek.com/harness/readme/community-wechat-official-account.png" alt="TraceAgent 团队微信公众号二维码" width="180" height="180"></td>
    </tr>
  </tbody>
</table>

## 参与贡献

参见 [CONTRIBUTING.md](CONTRIBUTING.zh.md)。

## 开发

请先阅读[开发指南](docs/development.zh.md)与[架构文档](docs/architecture.zh.md)。

面向 agent：请遵循 [AGENTS.md](AGENTS.md)。

## 引用

```bibtex
@misc{traceagent2026,
  title={TraceAgent: Everything is a Plugin},
  author={DeepSeek-AI},
  year={2026},
  publisher={GitHub},
  howpublished={\url{https://github.com/Eddym06/TraceAgent}},
}
```

## 许可证

[MIT](LICENSE)

第三方依赖及其许可证见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
