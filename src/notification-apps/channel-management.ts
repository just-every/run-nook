import type {Session} from '../base/modules/operator-auth/index.mjs'
import {fail,text} from '../family/team-chat/domain'
import {Context,memberFence,type StorageBindings} from '../platform/storage/context'
import {createConversation} from '../team/channel-creation.server'
import {archiveChannel,channelDetails,updateChannel} from '../team/channel-lifecycle.server'
import {changeChannelMember} from '../team/channel-membership.server'
import {channelWritable} from '../team/channel-policy'
import {audit,available,type Approval} from './context'

export const channelMethods=['conversations.info','conversations.create','conversations.invite','conversations.rename','conversations.setTopic','conversations.setPurpose','conversations.archive']

const localChannel=`EXISTS(SELECT 1 FROM nook_conversations room WHERE room.id=? AND room.kind IN ('channel','private')
 AND NOT EXISTS(SELECT 1 FROM nook_notification_sharing share WHERE share.conversation=room.id AND share.state<>'local'))`
const installationScope=`EXISTS(SELECT 1 FROM nook_notification_apps app JOIN nook_notification_capabilities cap ON cap.app=app.id
 WHERE app.id=? AND app.creator=? AND cap.manage_channels=1)`
const managedChannel=`(?=? OR EXISTS(SELECT 1 FROM nook_notification_managed_channels WHERE app=? AND conversation=?))`

// The shared team commands evaluate current policy as the installer. Every
// snapshot and write also checks the live approval, anchor and requested scope.
class ChannelManagementContext extends Context{
 constructor(env:StorageBindings,readonly approval:Approval,readonly target:string|null,readonly action:string){
  super(env,{operatorId:approval.creator??fail(404,'Channel unavailable')} as Session)
 }
 override get credentials(){
  const {id,hash,conversation}=this.approval
  return [id,hash,id,this.uid,conversation,this.uid,conversation,
   ...(this.target?[this.target,conversation,id,this.target,this.target]:[])]
 }
 override get fence(){
  return `${available} AND ${installationScope} AND ${memberFence} AND ${localChannel}
   ${this.target?`AND ${managedChannel} AND ${localChannel}`:''}`
 }
 override attribution(id:string){
  return [
   this.sql('INSERT INTO nook_notification_managed_channels VALUES(?,?)',this.approval.id,id),
   audit(this,this.approval.id,id,this.uid,'channel.create','confirmed',this.approval.name),
  ]
 }
 override async batch(statements:D1PreparedStatement[],conversation?:string,condition='1',values:any[]=[]){
  // Archiving the original approval channel pauses all of this grant's writes.
  // Keep this in the transaction so archiving that channel can still return its final state.
  const anchor=this.approval.conversation
  const guards=[channelWritable('?'),condition],bindings=[anchor,...values]
  if(conversation){
   guards.push(channelWritable('?'));bindings.push(conversation)
   statements=[...statements,audit(this,this.approval.id,conversation,this.uid,'channel.'+this.action,'confirmed',this.approval.name)]
  }
  return super.batch(statements,conversation,guards.map(guard=>`(${guard})`).join(' AND '),bindings)
 }
}

function channelFields(channel:{id:string;name:string;kind:string;version:number;topic:string;archived:boolean;description?:string}){
 return {id:channel.id,name:channel.name,is_private:channel.kind==='private',version:channel.version,topic:channel.topic,
  purpose:channel.description??'',is_archived:channel.archived}
}

export async function manageAppChannel(env:StorageBindings,app:Approval,method:string,input:Record<string,unknown>){
 const action=method.slice('conversations.'.length)
 if(action==='create'){
  const privacy=input.is_private
  const publicChannel=privacy===false||privacy==='false'||privacy==='0'
  if(!publicChannel&&privacy!==undefined&&privacy!==true&&privacy!=='true'&&privacy!=='1')fail(400,'Invalid channel privacy')
  const kind=publicChannel?'channel':'private'
  const channel=await createConversation(new ChannelManagementContext(env,app,null,action),{name:input.name,kind})
  return {ok:true,channel:channelFields(channel)}
 }
 const id=text(input.channel,128),c=new ChannelManagementContext(env,app,id,action)
 if(action==='info')return {ok:true,channel:channelFields(await channelDetails(c,id))}
 await c.writable(id)
 if(action==='invite'){
  if(typeof input.users==='string'&&input.users.includes(','))fail(400,'Invite one person per request')
  return changeChannelMember(c,id,{user:input.users},{requireNewMembership:true})
 }
 const version=typeof input.version==='string'&&/^\d+$/.test(input.version)?Number(input.version):input.version
 if(action==='archive'){
  const channel=await archiveChannel(c,id,{version,archived:true})
  return {ok:true,channel:channelFields(channel)}
 }
 const fields={'rename':'name','setTopic':'topic','setPurpose':'description'} as const
 const field=fields[action as keyof typeof fields]??fail(404,'Method unavailable')
 const value=input[field==='description'?'purpose':field]
 const channel=await updateChannel(c,id,{version,[field]:value})
 return {ok:true,channel:channelFields(channel)}
}
