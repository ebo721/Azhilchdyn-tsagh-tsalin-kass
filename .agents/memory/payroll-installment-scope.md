---
name: Payroll installment scope
description: Business expectations for salary paid in smaller amounts across three or more transfers.
---

Цалинг бага дүнгээр, 3 болон түүнээс олон хувааж олгож болно. Хэсэг бүрийг өөрийн банкны гүйлгээтэй холбож, төлөгдөөгүй хэсгийг цалингийн үлдэгдэлд хэвээр үлдээнэ.

**Why:** The user approved extending salary payments beyond the previous two-payment limit after asking how to reconcile smaller and split transfers.

**How to apply:** Do not reduce earned salary to match a partial transfer, combine separate bank transfers into a fictitious payment, or renumber existing installments when another is removed. Preserve historical bank and journal links.

Банкны гүйлгээг бодогдсон цалинд дутуу дүнгээр шууд холбоно. Дутуу хэсэг нь цалингийн өглөг болж үлдэж, дараагийн банкны гүйлгээг тэр үлдэгдэлд холбоод хаана. Урьдчилж цалин дээр төлөлт хувааж шивэхийг шаардахгүй.

**Why:** The user clarified this as the desired flow, rather than manually creating installments before bank reconciliation.

**How to apply:** Select the employee and saved payroll month from the bank transaction. Read amount and date from the bank, reuse an existing recorded payment when applicable, and keep debt within payroll's live saved-balance projection rather than creating a second generic payable.

Урьдчилгааны батлагдсан дүн нь бодитоор олгосон дүн биш. Хэсэгчлэн олгосон урьдчилгааны зөвхөн бодит төлөлтүүд болон баталгаажуулсан авлагын суутгалыг сүүл цалингаас тооцно.

**Why:** The user requested extending direct bank installments to approved advances while preserving prior single-payment links.

**How to apply:** Keep approved advance totals and actual disbursements distinct in every salary read, balance rebuild, and payable projection. Removing a bank link alone retains the recorded payment; cancelling an installment is a separate protected action.

Холбоос салсан цалинг банкны гүйлгээнд дахин холбоно. Банкны дүн бүртгэсэн цалингийн төлөлтөөс их байвал хэрэглэгчийн ил тод зөвшөөрлөөр зөрүүг ажилтны авлага болгоно; бодогдсон цалин болон байгаа төлөлтийг нэмэхгүй.

**Why:** The user confirmed that the unmatched salary transfer was larger than the recorded payment and explicitly chose an employee receivable for the excess, rather than more salary or next-month advance.

**How to apply:** Require an explicit split confirmation, reuse the existing salary cash entry unchanged, and reconcile the full bank amount with salary plus canonical employee receivable in one journal. Represent only the excess as additional cash outflow, not another payroll payment. Unlinking must reverse the receivable and remove its ancillary cash atomically, refusing if the receivable has settlements. Never silently assign an excess on an ordinary matching request.

Цалингийн гүйлгээг илүү дүнтэй банкны гүйлгээтэй холбоход журнал: Дт Цалингийн зардал 2,500,000₮, Дт Авлага 686,000₮, Кт Мөнгөн хөрөнгө 3,186,000₮. Касс: Цалин 2,500,000₮, Авлага 686,000₮; банкны зарлага нийт 3,186,000₮. Цаашид ч энэ зарчмыг мөрдөнө.

**Why:** The user explicitly specified this accounting and cash split as the standing rule.

**How to apply:** Treat the amounts as the user's example of salary plus excess receivable, not fixed constants. Do not classify the excess as salary expense or add a third cash expense for the full bank amount.

Урьдчилгаа олгохдоо «Авлага» хэсэгт бүртгэсэн тухайн ажилтны авлагаас сонгож суутгана; цалингийн илүү олголтын авлага энэ хүсэлтийн хүрээнд хамаарахгүй.

**Why:** The user explicitly selected registered receivables when asked which employee debt should be deducted.

**How to apply:** Separate non-cash receivable settlement from actual cash transfers. For a 500,000₮ advance with a 100,000₮ settlement, cash totals 400,000₮ and final payroll accounts for 500,000₮ once, not a second manual deduction. Reversal restores receivable debt without inventing cash.

Урьдчилгаа болон сүүл цалинд авлага нэг бүрчлэн сонгохгүй. Ажилтны нийт нээлттэй авлагыг харуулж дүнгээр суутгана; нийт авлагаас их дүнг хориглож, бага дүнгээр суутгахыг зөвшөөрнө.

**Why:** The user explicitly requested amount-only deductions against total registered receivables and confirmed that this applies to both advance and final salary.

**How to apply:** Allocate automatically from oldest originating document date, preserving per-document allocations for accounting and reversal. Do not turn unrelated manual deductions or payroll overpayment carryforwards into registered-receivable settlements.

Урьдчилгаа цалингийн нээлттэй хүснэгтэд идэвхгүй болон тухайн урьдчилгааны хугацаанд огт ажиллаагүй ажилтан харагдахгүй. Ажилтны дансны дугаарыг тусдаа баганад харуулна.

**Why:** The user explicitly reported inactive and unworked staff appearing in advances and requested an account-number column.

**How to apply:** Ordinary office staff need present/late attendance too; an effective guaranteed-salary exception remains eligible without attendance. Apply the same roster rule when approving saved drafts so hidden legacy rows are not approved. Filtering is not permission to delete approved payments, recalculate saved earnings, or rewrite closed months. This active-status restriction applies to open advances, not to historical monthly payroll's date-based employment coverage.
