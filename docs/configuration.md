# 环境配置

Rubidium 用环境变量做配置。直接镜像部署写入 `rubidium.env`，源码 Compose 部署写入 `.env`；环境文件使用 `chmod 600` 收紧权限，不提交密码或令牌。两种方式的独立安装步骤见[部署指南](deployment.md)。

> v2 只接受 `RUBIDIUM_*` 名称。删除所有 `BARKER_*` 变量（包括空值）；访问相应配置项时会拒绝旧名称。v1 数据与明文 `access-password.txt` 不再支持；请使用新的数据目录。

如果 alpha 实例预设过 `RUBIDIUM_PASSWORD`，之后又在网页或命令行改过访问密码，**首次启动 beta 时请保留原环境密码与会话签名密钥**。beta 会升级密码记录，不需要重新设置密码；升级成功后，仅轮换 `RUBIDIUM_SESSION_SECRET` 会注销旧会话，不会恢复旧密码。若首次启动提示无法验证旧记录，请恢复原配置再启动，或按[部署指南](deployment.md)在本地重置访问密码。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `RUBIDIUM_PASSWORD` | 未设置 | 访问密码，8–300 个字符。设好之后直接用它登录，跳过首次初始化页面。 |
| `RUBIDIUM_SETUP_TOKEN` | 未设置 | 引导令牌，32–300 个字符。设置后会开放首次初始化，但得先输入这个令牌才能设密码。初始化完成后可以删掉。 |
| `RUBIDIUM_ALLOW_SETUP` | 未启用 | 设为 `1`、`true` 或 `yes` 时，不带令牌也能初始化。只建议在本机或内网这类受控环境里开。如果同时配了引导令牌，那仍然要输令牌。 |
| `RUBIDIUM_SESSION_SECRET` | 自动生成，存在数据目录 | 用来给登录会话签名，16–300 个字符。默认密钥随数据卷保留，也可手动预设；更换密钥会让现有会话全部失效。 |
| 登录失败计数 | 每个浏览器独立 | 默认以服务端签名的 HttpOnly Cookie 隔离各浏览器的失败次数；每个计数器 10 分钟内 5 次失败后暂时锁定。可信代理模式改用代理提供的客户端地址；所有请求仍共用防爆破总上限。 |
| `RUBIDIUM_DATA_DIR` | `./data`（容器内是 `/app/data`） | 留空使用默认目录；放 schema 6 的 `rubidium.sqlite` 数据库和会话签名密钥，不能放在 `.next` 目录里。Docker 中必须位于持久卷挂载内。 |
| `RUBIDIUM_TRUST_PROXY` | 不信任代理头 | 只有在可信的 HTTPS 反向代理会覆写客户端地址与协议头时才设成 `1`、`true` 或 `yes`。开了之后，应用才会采信这些代理头作为登录限流身份及协议来源。 |
| `RUBIDIUM_COOKIE_SECURE` | 跟随可信代理的协议 | 设成 `1`、`true` 或 `yes` 会强制 Cookie 带 Secure 标记。如果只用 HTTP 访问，别开这个，否则会登录不上。 |
| `RUBIDIUM_BIND_ADDR` | `127.0.0.1` | Compose 在宿主机上绑定的地址。只有前面有代理、网络层也做了防护，才改成 `0.0.0.0`。 |
| `RUBIDIUM_PORT` | `3000` | Compose 在宿主机上暴露的端口。容器内部固定是 `3000`。 |
| `RUBIDIUM_BACKUP_KEY` | 未设置 | 运维加密备份用的口令，16–1024 个 UTF-8 字节。别把口令和备份文件放在一起。 |
| `RUBIDIUM_BACKUP_KEY_FILE` | 未设置 | 从文件读备份口令。文件权限必须是 `0600`；设了它就优先于 `RUBIDIUM_BACKUP_KEY`。 |

## 界面语言与时区

第一次打开时，界面会根据浏览器的 `Accept-Language` 自动选简体中文、繁體中文或 English。如果开了 `RUBIDIUM_TRUST_PROXY`，应用还会参考代理传来的国家码（`X-Vercel-IP-Country`、`CF-IPCountry` 或 `Fly-Client-Country`）猜一下语言。之后只要你手动选过，就一直按你的选择来。登录页和工作区右上角都有语言菜单，随时可以切。

语言和时区是分开的，切换语言不会顺带改时区：

- 初始化时默认用浏览器报告的时区，之后可以在设置页改全局显示时区。
- 每条提醒也可以单独指定自己的时区。

访问密码只会以 scrypt 哈希的形式保存，不存明文。

网页端的加密导入导出，以及运维备份命令，见[数据管理](data-management.md)。
