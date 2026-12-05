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

加密备份和恢复会在系统临时目录（可用 `TMPDIR` 指定）创建权限为 `0700` 的明文暂存目录，内部文件为 `0600`。正常返回或捕获到错误时会清理，但 `SIGKILL`、进程崩溃或断电仍可能留下明文数据库和签名密钥。对临时存储也有加密要求的部署，应将 `TMPDIR` 指向容量足够的私有 tmpfs 或受控的加密文件系统；加密输出文件本身不代表暂存文件已经加密。

TODO: 消除加密备份与恢复的持久明文暂存，或强制使用经过验证的临时存储；完成条件是在快照和加解密的各个阶段强制终止进程后，磁盘上均不残留明文临时数据，并保持现有备份格式兼容。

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
