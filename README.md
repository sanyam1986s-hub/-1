# Bobo Engineering Suite (หน้ารวมโปรแกรม)

ศูนย์รวมเว็บแอปวิศวกรรมโครงสร้างของ Bobo — คลิกไอคอนแล้วใช้งานได้ทันที, PWA ใช้ออฟไลน์ได้, ตรวจเวอร์ชันใหม่ของทุกโปรแกรมอัตโนมัติ

- เว็บ: https://sanyam1986s-hub.github.io/-1/
- คู่มือ: `help.html` · ประวัติ: `CHANGELOG.md`

## โครงสร้าง
| ไฟล์ | หน้าที่ |
|---|---|
| `apps.json` | รายชื่อโปรแกรม หมวด คำแนะนำ วิธีอ่านเวอร์ชัน (แก้ไฟล์นี้ไฟล์เดียวเพื่อเพิ่ม/แก้โปรแกรม) |
| `js/version-core.js` | ตรรกะล้วน: อ่าน/เทียบเวอร์ชัน ลายนิ้วมือไฟล์ หาไฟล์ที่ต้องเก็บออฟไลน์ (มี unit test) |
| `js/hub.js` | หน้าจอ: การ์ด ค้นหา หมวด รายการโปรด แจ้งเตือน บันทึกออฟไลน์ |
| `sw.js` | Service worker: เก็บหน้ารวม, สำเนาออฟไลน์ของโปรแกรมที่ไม่มีระบบออฟไลน์เอง (`run/<folder>/`), CDN |
| `css/hub.css` | ธีมฟ้า-ชมพู สว่าง/มืด |
| `tests/run-tests.js` | `node tests/run-tests.js [โฟลเดอร์ที่ clone แอปไว้]` |
| `tools/bump.sh` | bump เวอร์ชันทุกไฟล์ |
| `tools/build-single.py` | สร้างไฟล์เดียวสำหรับสำรอง (`versions/`) |
| `tools/make_icons.py` | วาดไอคอน PNG |

## ขั้นตอนออกเวอร์ชัน
1. แก้โค้ด → `tools/bump.sh x.y.z` → เพิ่มบันทึกใน `CHANGELOG.md`, `version.json`, `help.html#changelog`
2. `node tests/run-tests.js <clones>` ต้อง 0 FAIL
3. `python3 tools/build-single.py . https://sanyam1986s-hub.github.io/-1/ versions/Bobo_Suite_vx.y.z.html`
4. commit + push `main` และ `gh-pages` → ตรวจเว็บจริง → สำรอง Drive
