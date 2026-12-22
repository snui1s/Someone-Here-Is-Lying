# ใครคือหมาป่า

8 ตัวละครเล่นเกมหมาป่ากันเองจนจบ คนดูจับพิรุธ แล้วทายบทให้ถูกครบทุกคน ทำงานในเบราว์เซอร์ล้วน

```
npm install
npm run dev        # เปิดเกม
npm test           # เทสต์ทั้งหมด
npm run build      # ไฟล์พร้อมขึ้นเว็บใน dist/
npm run report     # จำลอง 1,000 เกมต่อระดับ
npm run fit        # ฝึกน้ำหนัก solver ใหม่ ต้องทำทุกครั้งที่แก้พฤติกรรมตัวละคร
node scripts/print-game.ts <seed> <easy|normal|hard> --thoughts --curated
```

| โฟลเดอร์ | หน้าที่ |
|---|---|
| `src/engine` | กติกา, RNG, `PlayerView` |
| `src/brain` | นิสัย ความสงสัย และการตัดสินใจ เห็นแค่ `PlayerView` |
| `src/speech` | `SpeechRenderer` แปลง intent เป็นข้อความ ประโยคกลางอยู่ใน `phrases.ts` เสียงของแต่ละตัวอยู่ใน `voices.ts` |
| `src/solver` | ให้คะแนนการจัดบททุกแบบจากข้อมูลสาธารณะ |
| `src/sim` | เล่นเกมจนจบ และคัดเกมที่ทายได้ |
| `src/app` | หน้าเว็บ ความลับอยู่ใน closure ของ `Session` จนกว่าจะส่งคำตอบ |

กติกาและเกณฑ์คัดที่ตกลงเพิ่มอยู่ใน [docs/rules-decisions.md](docs/rules-decisions.md)
