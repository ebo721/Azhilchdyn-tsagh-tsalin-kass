declare module "@hnw/date-tibetan" {
  export class CalendarMongolian {
    constructor(cycle?: number, year?: number, month?: number, leapMonth?: boolean, day?: number, leapDay?: boolean);
    fromGregorian(year: number, month: number, day: number): this;
    get(): [number, number, number, boolean, number, boolean];
    toGregorian(): { year: number; month: number; day: number };
  }
}
