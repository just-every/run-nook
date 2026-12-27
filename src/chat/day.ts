import {isCalendarDay} from '../family/team-chat/domain'

/** One short day style: "Tuesday 27 Oct", with the year only when it is not this one. */
export function dayLabel(value:string|number|Date){
 const date=new Date(value),part=(options:Intl.DateTimeFormatOptions)=>new Intl.DateTimeFormat('en-US',options).format(date)
 return `${part({weekday:'long'})} ${date.getDate()} ${part({month:'short'})}${date.getFullYear()===new Date().getFullYear()?'':' '+date.getFullYear()}`
}
/** The local calendar day a timestamp falls on, for telling where a day changes. */
export const dayKey=(value:string|number|Date)=>{const date=new Date(value);return date.getFullYear()+'-'+date.getMonth()+'-'+date.getDate()}
/** Keep the same day and year everywhere, including in older versions. */
const calendarDay=new Intl.DateTimeFormat(undefined,{timeZone:'UTC',weekday:'short',day:'numeric',month:'short',year:'numeric'})
export function dueDate(deadline:string|null){
 if(!deadline)return 'No due date'
 if(!isCalendarDay(deadline))return `Invalid due date (${deadline})`
 return 'Due '+calendarDay.format(new Date(deadline))
}
