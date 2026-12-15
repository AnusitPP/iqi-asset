# วิธีทำงานใน IQI Asset Checker

## Git workflow

- ใช้ `dev` เป็นฐานของทุกงานพัฒนาและเป็นปลายทางของ PR สำหรับงานเหล่านั้น
- ทดสอบบน Dev ก่อนปล่อยขึ้น Production เมื่อพร้อมปล่อย ให้เปิด PR จาก `dev` เข้า `main` และปล่อยจาก `main` เท่านั้น

## แยก Dev และ Production

| สภาพแวดล้อม | Git และ Vercel | การตั้งค่า |
| --- | --- | --- |
| Dev | `dev` ใช้ Vercel Preview ที่กำหนดค่าสำหรับ branch นี้ ส่วนการรันในเครื่องใช้ `.env` ที่ root และ `frontend/.env.local` | ใช้ Google Sheets สำหรับครุภัณฑ์และ authentication ชุดทดสอบ, โฟลเดอร์ Drive ทดสอบ, OAuth และ secrets ของ Dev รวมถึง SMTP และ Google Chat ที่ส่งไปยังผู้รับทดสอบเท่านั้น |
| Prod | `main` ใช้ Vercel Production | ใช้ข้อมูลจริงและ secrets ของ Production ตั้งค่าใน Vercel Production Environment Variables |

- ตั้ง OAuth redirect URI ให้ตรงกับ URL ของแต่ละสภาพแวดล้อม
- ใช้ `.env.example` และ `frontend/.env.example` เป็นรายการอ้างอิง ตั้งค่าจริงนอก Git และตรวจปลายทางของ Sheets, Drive, อีเมล และ Google Chat ก่อนทดสอบงานที่เขียนข้อมูลหรือส่งแจ้งเตือน
- ดูรายละเอียดการตั้งค่าใน [คู่มือ Vercel](docs/vercel-deployment.md)
