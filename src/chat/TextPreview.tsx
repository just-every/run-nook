import {InertPreview,type InertPreviewProps} from '../files/InertPreview'
import './composition/composition.css'

export function TextPreview(props:InertPreviewProps){
 return <InertPreview {...props} chat/>
}
