---
name: Employee insurance import scope
description: Why insurance-report identity imports do not replace salary settings or employee display names.
---

НДШ загвараар одоо байгаа ажилтны мэдээлэл шинэчлэхэд ижил овог, нэртэй ажилтан байвал хэрэглэгчээр аль хүн болохыг сонгуулна. Регистр таарсан ч нэр давхардвал автоматаар эхний хүнийг сонгохгүй.

**Why:** The user explicitly said “Ижил овог нэртэй ажилтан байвал лавлаж асууна.”

**How to apply:** Keep duplicate resolution explicit and never infer permission to create new employees from an unmatched report row.

Treat the insurance template's salary and income columns as reported amounts, not instructions to replace contractual salary, salary history, tax exemptions or payments. Empty cells preserve stored metadata.

**Why:** Reporting totals may include bonuses or a partial period and do not establish an effective-dated salary agreement. An identity import must not modify financial history.

**How to apply:** Import reporting identity/contact fields only. Any later request to import financial values needs a separately scoped effective-dated payroll workflow.

Keep the official given name separate from an employee's existing initial-prefixed display name.

**Why:** The report needs an unabridged name, while silently replacing display names can alter established directory labels and consumers of employee identity.

**How to apply:** Use the reporting given name in official exports; do not treat an identity import as permission to rewrite historical document names.

For the insurance-system employee registration template, the column “Овог” maps to the saved parent-name field (`parentName`), not the clan-name field.

**Why:** The user clarified that this is how their insurance system labels the employee's parent name.

**How to apply:** Populate the registration template's “Овог” column from `parentName`; keep `clanName` separate.

Ажилтны таних мэдээлэлд “Ургийн овог” болон “Эцэг/эхийн нэр”-ийг “Хоёуланг тусад нь” хадгална. Ургийн овог optional; нэр, регистрийн дугаар, утас заавал бөглөгдөнө. Регистрийн дугаар давхцахгүй байна.

**Why:** The user explicitly chose both surname types separately, initially required all four fields, then clarified that clan name is optional while registration numbers must stay unique.

**How to apply:** Keep parent-name and clan-name distinct in employee forms and official reporting; never collapse them into one ambiguous “Овог” input. Do not require a clan name to save an employee or export an otherwise valid insurance row; preserve transactional duplicate-registration checks.

Excel upload хийхэд утасны дугаар, email хаяг заавал шаардахгүй. Хоосон нүд өмнө хадгалсан холбоо барих мэдээллийг арилгахгүй.

**Why:** Хэрэглэгч Excel upload-д утас, email-ийг заавал шаардахгүй болгохыг хүссэн.

**How to apply:** Импортод эдгээр утга болон багана байхгүй байж болно. Утга оруулсан бол хэлбэрийн шалгалтыг хэвээр хадгална. Энэ нь ажилтан гараар нэмэх, засах маягтын утасны шаардлагыг өөрчлөх хүсэлт биш.

Импортод орхисон холбоо барих талбарыг өмнөх хуучин форматтай утгаар нь дахин шалгаж импорт хаахгүй; өөрчлөхгүй хадгална.

**Why:** Optional байх дүрэм зөвхөн нийлүүлсэн утгад үйлчилнэ. Өмнө хадгалсан дугаарын формат шинэ импортод хамаарахгүй; түүнийг шаардах нь утасгүй импортлох боломжийг дахин хаадаг.

**How to apply:** Шинээр нийлүүлсэн утга ба хадгалсан утгын эх үүсвэрийг ялгаж шалгана. Хоосон нүдээр хуучин холбоо барих мэдээллийг цэвэрлэх эсвэл засах гэж таамаглахгүй.

НДШ тайлангийн утасны `0` нь “дугааргүй” гэсэн тэмдэглэгээ; Монголын зөв `+976` угтвартай дугаар нь буруу дугаар биш.

**Why:** Бодит НДШ экспорт хоосон утсыг `0`-ээр, зарим зөв дугаарыг улсын кодтой гаргадаг. Зөвхөн зохиомол хоосон-нүдний шалгалт энэ ялгааг илрүүлээгүй.

**How to apply:** Импортын тэмдэглэгээ, улсын кодыг талбарын утга шалгахаас өмнө хэвийн болгоно. Бодит файлын хэлбэрийг хувийн мэдээлэлгүй жишээгээр туршиж, нэг мөрийн засвараар хязгаарлалгүй бусад мөрийг шалгана.
