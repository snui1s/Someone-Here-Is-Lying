# ใครคือหมาป่า _(find_the_wolf_among_ai)_

![หน้าจอเกม: แชทกลุ่มตอนประกาศโหวต](docs/assets/banner.png)

[![CI](https://github.com/snui1s/find_the_wolf_among_ai/actions/workflows/ci.yml/badge.svg?event=pull_request)](https://github.com/snui1s/find_the_wolf_among_ai/actions/workflows/ci.yml)
[![standard-readme compliant](https://img.shields.io/badge/readme%20style-standard-brightgreen.svg?style=flat-square)](https://github.com/RichardLitt/standard-readme)

ตัวละคร 8–10 คนเล่นเกมหมาป่ากันเองในแชทกลุ่ม คุณดูแล้วทายบทให้ถูกครบทุกคน

คุณเป็นผู้ตัดสิน: ดูว่าใครพูดอะไร จับพิรุธ แล้วส่งคำตอบได้ครั้งเดียว ตัวละครคิดด้วยกฎที่เขียนไว้ทั้งหมด ไม่ได้ใช้ AI และทุกอย่างทำงานในเบราว์เซอร์ ไม่มีเซิร์ฟเวอร์

ชื่อแพ็กเกจใน `package.json` คือ `find-the-wolf` เพราะชื่อเต็มของ repository ยาวเกินจำเป็น

## Table of Contents

- [Background](#background)
- [Install](#install)
- [Usage](#usage)
- [Changing the characters](#changing-the-characters)
- [Project structure](#project-structure)
- [Maintainers](#maintainers)
- [Contributing](#contributing)
- [License](#license)

## Background

อยากให้การดูเกมหมาป่าสนุกเหมือนดูคนฉลาดสองฝั่งอ่านใจกัน ตัวละครจึงโกหก วางกับดัก จำเรื่องวันก่อน และพลาดได้ โดยคนดูเห็นแค่สิ่งที่ทุกคนในวงเห็น

### Levels

| ระดับ | ผู้เล่น | บท |
|---|---|---|
| ง่าย | 8 คน | หมาป่า 1, ผู้หยั่งรู้, ตัวตลก, ชาวบ้าน 5 |
| ปกติ | 10 คน | หมาป่า 2, ผู้หยั่งรู้, บอดี้การ์ด, ตัวตลก, ชาวบ้าน 5 |
| โหด | 10 คน | หมาป่า 1, ลูกหมาป่า, ผู้หยั่งรู้, บอดี้การ์ด, ตัวตลก, ชาวบ้าน 5 |

โหมดโหดตัวละครฉลาดกว่า วางกับดักใส่กันบ่อยกว่า และเบาะแสชี้ขาดน้อยกว่า

### See Also

- [กติกาและเกณฑ์คัดเกม](docs/rules-decisions.md)
- [ศึกอ่านใจ: กับดักทั้งหมด สิ่งที่ลองแล้วตัดทิ้ง และสิ่งที่จะทำต่อ](docs/mind-games.md)
- [ตัวอย่างเกมพร้อมเฉลย](docs/samples)

## Install

ต้องมี [Node.js](https://nodejs.org) 24

```sh
npm ci
```

## Usage

```sh
npm run dev
```

เปิดลิงก์ที่ขึ้นในเทอร์มินัล เลือกระดับ แล้วกดเริ่ม

รหัสเกมเดียวกันในระดับเดียวกันได้เกมเดียวกันเสมอ จึงส่งรหัสให้เพื่อนเล่นแข่งกันได้ แต่ถ้าโค้ดเปลี่ยนพฤติกรรมตัวละคร รหัสเดิมจะได้เกมใหม่

### CLI

```sh
npm run build        # ตรวจ type แล้วสร้างไฟล์พร้อมขึ้นเว็บใน dist/
npm run test:quick   # เทสต์ชุดเร็ว ราว 2 นาที เป็นชุดเดียวกับที่ CI รัน
npm test             # เทสต์ทั้งหมด ราวครึ่งชั่วโมง
npm run report       # จำลอง 1,000 เกมต่อระดับ ดูอัตราชนะและอัตราผ่านการคัด
npm run fit          # ฝึกน้ำหนักของตัวแก้เกมใหม่

# พิมพ์เกมทั้งเกมพร้อมบทจริงและความคิดในใจ ระดับคือ easy, normal หรือ hard
node scripts/print-game.ts demo hard --thoughts --curated
```

## Changing the characters

ตัวแก้เกมเรียนจากเกมจำลอง แก้พฤติกรรมตัวละครเมื่อไรต้องทำตามนี้

1. `npm run fit`
2. `npm run report` ดูว่าไม่มีฝ่ายไหนชนะขาด และเกมที่ผ่านการคัดไม่น้อยกว่า 5%
3. สร้างตัวอย่างใน `docs/samples/` ใหม่ด้วย `scripts/print-game.ts`
4. ถ้าเกมที่เล่นค้างไว้จะไม่ตรงกับของเดิม ให้เปลี่ยน `KEY` ใน `src/app/saved.ts`
5. `npm test`

## Project structure

| โฟลเดอร์ | หน้าที่ |
|---|---|
| `src/engine` | กติกา, RNG และ `PlayerView` |
| `src/brain` | นิสัย ความสงสัย กับดัก และการตัดสินใจ |
| `src/speech` | แปลงสิ่งที่ตั้งใจพูดเป็นข้อความ ประโยคกลางอยู่ใน `phrases.ts` ประโยคประจำตัวอยู่ใน `signatures.ts` น้ำเสียงอยู่ใน `voices.ts` |
| `src/solver` | ให้คะแนนการจัดบททุกแบบจากสิ่งที่ทุกคนเห็น |
| `src/sim` | เล่นเกมจนจบ และคัดเฉพาะเกมที่เบาะแสพอให้ทายได้ |
| `src/app` | หน้าเว็บ |

### Rules that must hold

- สมองของตัวละครเห็นแค่ `PlayerView` ของตัวเอง ไม่เห็นบทของคนอื่น
- ตัวแต่งบทพูดไม่รู้บทจริงและไม่รู้ความคิดในใจ
- ก่อนส่งคำตอบ บทจริงและความคิดในใจต้องไม่โผล่ในหน้าเว็บ DOM หรือ console ความลับอยู่ใน closure ของ `Session`
- สุ่มผ่าน RNG ที่มี seed เท่านั้น

## Maintainers

[@snui1s](https://github.com/snui1s)

## Contributing

มีคำถามหรือเจอเกมที่แปลก เปิด [issue](https://github.com/snui1s/find_the_wolf_among_ai/issues) ได้ พร้อมบอกรหัสเกมกับระดับ รับ PR

ก่อนเปิด PR

- รัน `npm test` ให้ผ่าน เพราะ CI ตรวจแค่ type, build และเทสต์ชุดเร็ว
- ถ้าแก้พฤติกรรมตัวละคร ทำตาม [Changing the characters](#changing-the-characters) ให้ครบ
- ถ้าแก้ README ให้เป็นไปตาม [standard-readme](https://github.com/RichardLitt/standard-readme)

## License

UNLICENSED © [snui1s](https://github.com/snui1s)
