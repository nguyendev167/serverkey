# Sửa bản đã push và quay lại bản trước

Mốc trước đợt thêm trang chi tiết key là commit `c5bb3ea4e2b2fbd25cb7f5eeb69a320a0acaca00`, được giữ bằng tag `rollback/pre-key-details-c5bb3ea`. Bản có trang chi tiết được đánh dấu bằng tag `release/key-details-v1`.

## Sửa rồi repush

Nếu chức năng hoặc giao diện chưa đúng yêu cầu, sửa mã trong `D:\HNHAOV.XYZ`, chạy kiểm thử liên quan, xem thay đổi rồi tạo một commit sửa và push lên `main`. VPS tiếp tục dùng lệnh cập nhật hiện tại. Cách này giữ lại dữ liệu đã phát sinh trên web.

Ví dụ với sửa giao diện, sau khi chỉnh hai tệp:

```powershell
Set-Location 'D:\HNHAOV.XYZ'
node --check public/app.js
git diff -- public/app.js public/style.css
git add -- public/app.js public/style.css
git diff --cached --check
git commit -m "fix: adjust key details interface"
git push origin main
```

Trên VPS:

```bash
cd /opt/serverkey
sudo sh update.sh
```

Nếu chỉ hoàn tác một commit giao diện, dùng `git revert` với mã commit cần hoàn tác, kiểm tra thay đổi rồi push commit hoàn tác. Lịch sử vẫn được giữ và `update.sh` có thể kéo bản mới bằng fast-forward. Không cần force-push hoặc reset lịch sử đã công bố.

## Quay lại trước đợt chi tiết key

Đợt này nâng SQLite từ schema 5 lên 6. Mã cũ không xử lý trạng thái tạm ngưng, vì vậy quay lại toàn bộ bản cũ cần cả mã và bản SQLite trước nâng cấp.

Khôi phục SQLite trước nâng cấp sẽ đưa dữ liệu về đúng thời điểm của bản sao lưu đó. Các tài khoản, key và thay đổi phát sinh sau mốc đó không tự xuất hiện trong dữ liệu được khôi phục. Quy trình bên dưới giữ thêm một bản dữ liệu hiện tại trước khi thay thế. Nếu cần giữ toàn bộ dữ liệu mới, ưu tiên sửa và repush.

### Hoàn tác mã trên máy phát triển

Dùng khi muốn hoàn tác đúng đợt được đánh dấu. Kiểm tra các thay đổi đang làm trước khi chạy.

```powershell
Set-Location 'D:\HNHAOV.XYZ'
git fetch origin --tags
git revert --no-edit release/key-details-v1
git push origin main
```

Nếu các commit thêm sau đó gây xung đột, cần giải quyết và kiểm tra lại trước khi push. Không chạy cập nhật VPS ở bước này nếu chưa chuẩn bị dữ liệu tương thích.

### Tìm bản SQLite trên VPS

```bash
cd /opt/serverkey
sudo docker compose exec -T web node --input-type=module -e 'import {readdirSync} from "node:fs"; console.log(readdirSync(process.env.KEY_CENTER_DATA).filter(n=>/^seller\.before-key-details-.*\.sqlite$/.test(n)).join("\n"));'
```

Lấy chính xác tên tệp được in ra. Nếu web container không chạy, có thể dùng `sudo docker compose run --rm --no-deps -T --entrypoint node web` thay phần `sudo docker compose exec -T web node` trong lệnh liệt kê.

### Khôi phục dữ liệu khi đã chọn bản sao lưu

Thay `seller.before-key-details-ID.sqlite` trong lệnh dưới bằng tên tệp thực tế. Chỉ chạy sau khi đã chấp nhận đưa dữ liệu về mốc sao lưu. Dừng web để không có thao tác ghi đồng thời.

```bash
sudo docker compose stop web
sudo docker compose run --rm --no-deps -T --entrypoint node web --input-type=module - seller.before-key-details-ID.sqlite <<'NODE'
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {copyFileSync,renameSync,rmSync,chmodSync,existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
const name=process.argv[2];
if(!/^seller\.before-key-details-[a-zA-Z0-9-]+\.sqlite$/.test(name)) throw Error('Invalid snapshot filename');
const directory=process.env.KEY_CENTER_DATA;
if(!directory) throw Error('Missing database directory');
const snapshot=join(directory,name), current=join(directory,'seller.sqlite');
if(!existsSync(current)) throw Error('Current database is missing');
const old=new DatabaseSync(snapshot,{readOnly:true});
if(old.prepare('PRAGMA user_version').get().user_version!==5) throw Error('Snapshot must use schema 5');
if(old.prepare('PRAGMA quick_check').get().quick_check!=='ok') throw Error('Snapshot integrity check failed');
if(old.prepare('PRAGMA foreign_key_check').all().length) throw Error('Snapshot foreign keys are invalid');
old.close();
const db=new DatabaseSync(current);
const saved=join(directory,'seller.before-manual-rollback-'+randomUUID()+'.sqlite');
db.exec("VACUUM INTO '"+saved.replaceAll("'","''")+"'");
db.close();
chmodSync(saved,0o600);
const staged=current+'.restore-'+randomUUID();
copyFileSync(snapshot,staged);
chmodSync(staged,0o600);
for(const suffix of ['-wal','-shm']) rmSync(current+suffix,{force:true});
renameSync(staged,current);
console.log('Saved current database at '+saved);
console.log('Restored '+name);
NODE
```

Sau khi đã push commit hoàn tác và khôi phục đúng SQLite, cập nhật mã/image rồi khởi động lại:

```bash
git pull --ff-only
sudo docker compose build --pull web
sudo docker compose up -d --no-build --wait --wait-timeout 120 web
curl -fsS https://hnhaov.xyz/healthz
```

Các bước này không xóa Docker volume. Giữ các tệp sao lưu trong volume riêng của ứng dụng và không đưa chúng lên GitHub. Container dùng lại volume cơ sở dữ liệu đã có.

Bản dữ liệu hiện tại được giữ ở `seller.before-manual-rollback-*.sqlite`. Khôi phục dữ liệu trước nâng cấp là thao tác riêng, không được thực hiện chỉ vì đã chạy `git revert`.

Kiểm thử khôi phục SQLite chạy trên dữ liệu tạm, kiểm tra bản sao lưu hiện tại và việc từ chối ảnh chụp sai schema. Quy trình Docker đầy đủ cần được kiểm tra trên VPS vì máy phát triển chưa có Docker.
