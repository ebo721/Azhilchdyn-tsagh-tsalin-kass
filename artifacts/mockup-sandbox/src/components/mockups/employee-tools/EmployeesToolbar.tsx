import { useMemo, useState } from "react";
import { Download, FileSpreadsheet, Plus, Search } from "lucide-react";
import "./_group.css";

type Employee = {
  name: string;
  role: string;
  phone: string;
  type: "office" | "shift";
  shift: string;
  salary: string;
  status: "Идэвхтэй" | "Идэвхгүй";
};

const rows: Employee[] = [
  { name: "Бат-Эрдэнэ Дорж", role: "Ерөнхий менежер", phone: "99112233", type: "office", shift: "", salary: "2,500,000₮", status: "Идэвхтэй" },
  { name: "Оюунчимэг Ганболд", role: "Нягтлан бодогч", phone: "88123456", type: "office", shift: "", salary: "1,800,000₮", status: "Идэвхтэй" },
  { name: "Тэмүүлэн Болд", role: "Кассчин", phone: "99001122", type: "shift", shift: "Өглөө", salary: "85,000₮", status: "Идэвхтэй" },
  { name: "Саруул Энх", role: "Үйлчилгээний ажилтан", phone: "86004567", type: "shift", shift: "Орой", salary: "80,000₮", status: "Идэвхтэй" },
];

const buttonBase = "inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-lg border px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const outlineButton = `${buttonBase} border-border bg-background text-foreground hover:bg-secondary`;

export function EmployeesToolbar() {
  const [typeFilter, setTypeFilter] = useState<"all" | "office" | "shift">("all");
  const [shiftFilter, setShiftFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [month, setMonth] = useState("2026-11");
  const filteredRows = useMemo(() => rows.filter((employee) => {
    const matchesType = typeFilter === "all" || employee.type === typeFilter;
    const matchesShift = shiftFilter === "all" || employee.shift === shiftFilter;
    const matchesSearch = `${employee.name} ${employee.role} ${employee.phone}`.toLowerCase().includes(search.toLowerCase());
    return matchesType && matchesShift && matchesSearch;
  }), [search, shiftFilter, typeFilter]);

  return (
    <main className="min-h-screen bg-background p-5 font-sans text-foreground sm:p-8">
      <div className="mx-auto max-w-[1480px] space-y-5">
        <header className="flex items-center justify-between">
          <h1 className="text-2xl font-bold tracking-tight">Ажилчид</h1>
          <span className="rounded-full border border-border bg-card px-3 py-1.5 text-xs font-semibold text-muted-foreground">{filteredRows.length} ажилтан</span>
        </header>

        <section className="rounded-xl border border-border bg-card p-3">
          <div className="flex flex-col gap-2.5 xl:flex-row xl:items-center">
            <div className="flex shrink-0 gap-1 rounded-xl bg-secondary/60 p-1">
              {(["all", "office", "shift"] as const).map((value) => (
                <button key={value} onClick={() => setTypeFilter(value)} aria-pressed={typeFilter === value} className={typeFilter === value ? `${buttonBase} h-8 border-primary bg-primary px-2.5 text-primary-foreground` : `${outlineButton} h-8 border-transparent bg-transparent px-2.5 hover:bg-background`}>
                  {value === "all" ? "Бүгд" : value === "office" ? "Оффис" : "Ээлж"} <span className="opacity-70">{rows.filter((employee) => value === "all" || employee.type === value).length}</span>
                </button>
              ))}
            </div>
            <input type="month" aria-label="Ээлжийн сар" title="Ээлжийн сар" value={month} onChange={(event) => setMonth(event.target.value)} className="h-9 w-full shrink-0 rounded-lg border border-input bg-background px-2 text-sm xl:w-[142px]" />
            <select aria-label="Ээлжээр шүүх" title="Ээлжээр шүүх" value={shiftFilter} onChange={(event) => setShiftFilter(event.target.value)} className="h-9 w-full shrink-0 rounded-lg border border-input bg-background px-2 text-sm xl:w-[156px]"><option value="all">Бүх ээлж</option><option>Өглөө</option><option>Орой</option></select>
            <div className="relative min-w-0 flex-1"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><input aria-label="Ажилтан хайх" value={search} onChange={(event) => setSearch(event.target.value)} className="h-9 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-sm" placeholder="Нэр, албан тушаал, утас" /></div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button aria-label="НДШ Excel татах" title="НДШ Excel татах" className={`${outlineButton} size-9 p-0`}><Download className="size-4" /></button>
              <button aria-label="Бүх ажилтны Excel татах" title="Бүх ажилтан · Excel" className={`${outlineButton} size-9 p-0`}><Download className="size-4" /></button>
              <button aria-label="НДШ Excel уншуулах" title="НДШ Excel уншуулах" className={`${outlineButton} size-9 p-0`}><FileSpreadsheet className="size-4" /></button>
              <button aria-label="Ажилтан нэмэх" title="Ажилтан нэмэх" className={`${buttonBase} h-9 border-primary bg-primary px-3 text-primary-foreground hover:opacity-90`}><Plus className="size-4" />Нэмэх</button>
            </div>
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border px-5 py-4">
            <h2 className="font-bold">Ажилтнууд</h2>
            <span className="rounded-full bg-secondary px-3 py-1 font-mono text-xs font-bold">{filteredRows.length}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left">
              <thead className="bg-secondary/50 text-[10px] uppercase tracking-wider text-muted-foreground"><tr><th className="px-5 py-3">Ажилтан</th><th className="px-5 py-3">Утас</th><th className="px-5 py-3">Төрөл / ээлж</th><th className="px-5 py-3">Цалин</th><th className="px-5 py-3">Төлөв</th></tr></thead>
              <tbody className="divide-y divide-border">
                {filteredRows.map((employee) => <tr key={employee.name} className="hover:bg-secondary/35">
                  <td className="px-5 py-4"><p className="text-sm font-semibold">{employee.name}</p><p className="text-xs text-muted-foreground">{employee.role}</p></td>
                  <td className="px-5 py-4 text-sm text-muted-foreground">{employee.phone}</td>
                  <td className="px-5 py-4 text-sm">{employee.type === "office" ? "Оффис" : `Ээлж · ${employee.shift}`}</td>
                  <td className="px-5 py-4 font-mono text-sm">{employee.salary}</td>
                  <td className="px-5 py-4"><span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">{employee.status}</span></td>
                </tr>)}
                {!filteredRows.length && <tr><td colSpan={5} className="px-5 py-10 text-center text-sm text-muted-foreground">Ажилтан олдсонгүй</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
  );
}
