// rer writes a complete contact set to the first-run content even when a
// subsequent answers file omits every contact from the previous installation.
export function companyContacts(content: Record<string,unknown>) {
 return Object.fromEntries(['email','phone','address','website']
  .filter(key=>typeof content[key]==='string').map(key=>[key,content[key]]))
}
