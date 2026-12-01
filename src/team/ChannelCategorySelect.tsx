import {workspaceCategory} from '../brand/workspace-profile.mjs'

type Props = {value?: string; disabled?: boolean; onChange?: (value: string) => void}

export function ChannelCategorySelect({value = '', disabled = false, onChange}: Props) {
 if (!workspaceCategory) return null
 return <label className="field">{workspaceCategory.label}
  <select name="category" {...(onChange ? {value, onChange: event => onChange(event.target.value)} : {defaultValue: value})} disabled={disabled}>
   <option value="">None</option>
   {value && !workspaceCategory.options.includes(value) && <option value={value}>{value}</option>}
   {workspaceCategory.options.map(option => <option key={option} value={option}>{option}</option>)}
  </select>
 </label>
}
