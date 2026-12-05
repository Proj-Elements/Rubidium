# 数据管理

v2.0.0 沿用 v2 的网页导出 version 2、数据库 schema 6、运维备份 manifest format 2 和加密文件头 `RUBIDIUM-OPS-BACKUP-2`。只接受这些 v2 格式，不支持 v1 数据库、导出文件或备份。原 v1 数据和备份应保留给 v1 实例。

## 网页导入与导出

在「设置 → 记录维护」里打开导出或导入弹窗。导出密码为 12–200 个字符，导入时必须提供同一个密码；密码不会存到服务器上，弄丢了就解不开文件。

导出文件用 scrypt 派生密钥、AES-256-GCM 加密，内容包括提醒、投递历史、通知渠道和偏好设置，但不含访问密码哈希、活动会话、API 凭据和调度器运行状态。导入会替换掉这些业务数据，操作前要二次确认；访问密码、会话和 API 凭据会保留。认证失败、文件损坏或格式不兼容时，现有数据不会被改动。网页通过仅限浏览器会话的 `/api/data/export` 和 `/api/data/import` 执行；API token 和 MCP 不能调用。

网页导入不会替换正在发送的通知。如果返回 `409`，请等待当前发送结束或调度器回收租约后再重试；不要手动清除队列或租约。

## 运维备份

普通备份走 SQLite 的在线备份接口，生成一致的快照。生产环境建议用加密模式：

```sh
pnpm data:backup:encrypted /secure/backups/rubidium-20261122.enc
```

恢复时指定一个还不存在的新目录：

```sh
pnpm data:restore:encrypted /srv/rubidium/data-restored /secure/backups/rubidium-20261122.enc
```

加密模式用 scrypt（N=32768）和 AES-256-GCM；恢复前会校验认证标签、校验和、SQLite 完整性、外键和 schema 兼容性。口令错误、文件损坏或版本不兼容都会中止，已有目录不会被覆盖。加密口令需为 16–1024 个 UTF-8 字节，可以用 `RUBIDIUM_BACKUP_KEY` 或权限为 `0600` 的 `RUBIDIUM_BACKUP_KEY_FILE` 提供；口令不要写进命令行参数、版本库或备份所在的目录。

本机环境可以这样无回显地读口令：

```sh
printf '备份加密密钥：'
IFS= read -r -s RUBIDIUM_BACKUP_KEY
printf '\n'
export RUBIDIUM_BACKUP_KEY
pnpm data:backup:encrypted /secure/backups/rubidium-20261122.enc
unset RUBIDIUM_BACKUP_KEY
```

恢复时用同样的方式读取原口令，然后执行：

```sh
printf '恢复加密密钥：'
IFS= read -r -s RUBIDIUM_BACKUP_KEY
printf '\n'
export RUBIDIUM_BACKUP_KEY
pnpm data:restore:encrypted /srv/rubidium/data-restored /secure/backups/rubidium-20261122.enc
unset RUBIDIUM_BACKUP_KEY
```

运维快照包含 `rubidium.sqlite` 中的通知渠道凭据与访问密码哈希，以及存在时的 `session-secret.txt`。不再备份旧版明文访问密码文件。恢复出来的目录仍然是明文运行数据，必须限制文件系统访问。普通 `data:backup` / `data:restore` 生成的是明文快照，只应该写到权限受控的加密存储里。

加密备份和恢复要求 Node.js 提供 SQLite `serialize` / `deserialize`（已验证 Node 24.22.2）。明文快照、签名密钥和解密内容只在进程内存中暂存，不使用 `TMPDIR`，也不会在内存不足时退回磁盘暂存。备份在同一只读事务内序列化 SQLite，包含已提交但尚未 checkpoint 的 WAL 数据；快照的读写版本字节转换为独立数据库格式，不依赖原 WAL。恢复先在内存中验证所有认证标签、文件清单、校验和、schema、完整性和外键，再撤销会话/API 凭据并写入用户指定的全新目标目录。格式 2 的旧加密备份仍可读取，新备份仍使用原加密文件头和清单格式。

内存操作默认限制为合计 **256 MiB** 明文（数据库、签名密钥和清单），避免直接序列化无上限的大数据库。SQLite 和 Node 缓冲区会同时持有快照副本，运行前要求至少有预计明文大小的三倍加 64 MiB 可用内存；实际峰值还受 SQLite 页缓存和宿主环境影响。可在执行前设置 `RUBIDIUM_BACKUP_MEMORY_LIMIT_MIB` 为 1–1024 的整数调整上限。超限或可用内存不足时会明确失败，且不创建输出目录；这不是截断备份。超过 1 GiB 的快照暂不支持该内存加密路径，应在受限的加密存储上使用普通备份/恢复及组织认可的外部加密流程，不能把未加密快照放到普通临时磁盘。

强制终止不会留下加密操作的明文暂存文件，但可能留下不完整的加密输出，或已经开始写入的最终恢复目录；不要将其当作成功备份或直接启动服务，应检查并移走该次未完成的输出，再选择新目标重试。源数据库和最终恢复目录仍是明文。内存内容也可能进入操作系统交换区、休眠镜像或 core dump；如需保护这些介质，须在宿主机禁用它们或提供适当的加密保护。这里不承诺 `SIGKILL` 后能执行文件清理或擦除物理内存。

读取实时 WAL 使用 SQLite 的只读连接，但只读连接仍可能创建或更新源目录中的 `rubidium.sqlite-shm`。若主文件是 schema 6、WAL 中提交了不兼容 schema，验证失败前也可能发生这种协调元数据变化。已复现的拒绝场景保持主数据库和 WAL 字节不变，未创建备份输出或明文临时快照；因此不要把该路径理解为所有源文件都严格逐字节不变。TODO: 在保留实时 WAL 快照一致性且不引入磁盘明文暂存的前提下实现更严格的拒绝前检查；验收须覆盖既有与缺失 SHM、跨进程写入以及所有源文件的逐字节比较。

数据库运行时可能用 WAL/SHM 辅助文件，所以别直接复制正在运行的 SQLite 主文件当备份。也不要把数据目录放在不支持文件锁和可靠写入的网络文件系统上，更不要让多个实例共用一个 SQLite 数据目录。恢复不会覆盖目标目录；容器部署必须把恢复后的数据目录挂载为容器内 `/app/data`，不能把 `RUBIDIUM_DATA_DIR` 指到持久卷挂载点之外。

## Docker 命名卷

下面的备份命令适用于直接运行镜像和源码 Compose 部署，容器默认都叫 `rubidium`；修改过名称时请替换。先在本机建临时口令文件并限制权限，再复制进容器：

```sh
KEY_FILE="$(mktemp)"
chmod 600 "$KEY_FILE"
trap 'rm -f "$KEY_FILE"; docker exec -u 0 rubidium rm -f /tmp/rubidium-backup-key >/dev/null 2>&1 || true' EXIT
printf '备份加密密钥：'
IFS= read -r -s RUBIDIUM_BACKUP_KEY
printf '\n'
printf '%s' "$RUBIDIUM_BACKUP_KEY" > "$KEY_FILE"
unset RUBIDIUM_BACKUP_KEY
mkdir -p /secure/backups
docker cp "$KEY_FILE" rubidium:/tmp/rubidium-backup-key
docker exec -u 0 rubidium chmod 600 /tmp/rubidium-backup-key
docker exec -u 0 -e RUBIDIUM_BACKUP_KEY_FILE=/tmp/rubidium-backup-key rubidium node /app/scripts/data-tools.mjs backup-encrypted /tmp/rubidium-backup-20261122.enc
docker cp rubidium:/tmp/rubidium-backup-20261122.enc /secure/backups/
docker exec -u 0 rubidium rm -r /tmp/rubidium-backup-20261122.enc
docker exec -u 0 rubidium rm -f /tmp/rubidium-backup-key
```

恢复前先停服务，并通过一次性容器恢复到宿主机受限目录中的全新子目录。恢复出的 SQLite 数据和密钥是明文；恢复目标必须尚不存在：

```sh
KEY_FILE="$(mktemp)"
chmod 600 "$KEY_FILE"
trap 'rm -f "$KEY_FILE"' EXIT
printf '恢复加密密钥：'
IFS= read -r -s RUBIDIUM_BACKUP_KEY
printf '\n'
printf '%s' "$RUBIDIUM_BACKUP_KEY" > "$KEY_FILE"
unset RUBIDIUM_BACKUP_KEY
RESTORE_PARENT="$PWD/rubidium-restores"
mkdir -m 700 "$RESTORE_PARENT"
IMAGE="$(docker inspect rubidium --format '{{.Image}}')"
docker stop rubidium
docker run --rm --user 0 \
  -e RUBIDIUM_BACKUP_KEY_FILE=/run/secrets/rubidium-backup-key \
  -v "$RESTORE_PARENT:/restore" \
  -v "$KEY_FILE:/run/secrets/rubidium-backup-key:ro" \
  -v /secure/backups:/backups:ro \
  --entrypoint node "$IMAGE" /app/scripts/data-tools.mjs restore-encrypted \
  /restore/data-restored-20261122 /backups/rubidium-backup-20261122.enc
docker run --rm --user 0 -v "$RESTORE_PARENT:/restore" \
  --entrypoint chown "$IMAGE" -R 1001:1001 /restore/data-restored-20261122
```

源码 Compose 部署在 `.env` 中将 `RUBIDIUM_DATA_SOURCE` 指向该恢复目录的实际绝对路径，然后重建容器（示例路径须替换）：

```dotenv
RUBIDIUM_DATA_SOURCE=/absolute/path/rubidium-restores/data-restored-20261122
```

```sh
docker compose up -d
```

Compose 将数据源固定挂载到容器 `/app/data`。默认 `rubidium-v2-data` 会沿用已有命名卷；若更换到新的宿主机恢复目录，先确认容器停机并保留原卷，验证成功前不要删除它。直接运行镜像时重建容器，将新目录挂载为 `/app/data`，例如 `-v "$RESTORE_PARENT/data-restored-20261122:/app/data"`；不要以新建空卷遮蔽恢复目录。确认数据没问题之前，原目录和原卷都留着，不要使用会删卷的清理选项。命令里的 `/secure/backups` 和恢复目录需换成实际路径；退出时删除临时口令文件。
