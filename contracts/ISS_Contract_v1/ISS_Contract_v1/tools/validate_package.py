#!/usr/bin/env python3
"""Independent ISS contract v1 validator. Does not run browser/runtime behaviors."""
import argparse, hashlib, io, json, math, re, struct, sys, zipfile
from pathlib import Path, PurePosixPath
import numpy as np
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation
from jsonschema import Draft202012Validator
ROOT=Path(__file__).resolve().parents[1]
SCHEMA=json.loads((ROOT/'schemas/package.schema.json').read_text())
KINDS={'robot':'issrobot','tool':'isstool','actuator':'issactuator','sensor':'isssensor','transport':'isstransport'}
CAPS={
 'static-v1':'tool.static-v1','vacuum-v1':'tool.vacuum-v1','parallel-gripper-v1':'tool.parallel-gripper-v1',
 'linear-binary-v1':'actuator.linear-binary-v1','rotary-binary-v1':'actuator.rotary-binary-v1',
 'object-detector-v1':'sensor.object-detector-v1','linear-transport-v1':'transport.linear-v1'}
PROFILES={'static-v1':'tool-static-v1','vacuum-v1':'tool-one-do-v1','parallel-gripper-v1':'tool-one-do-v1','linear-binary-v1':'actuator-one-do-v1','rotary-binary-v1':'actuator-one-do-v1','object-detector-v1':'sensor-one-di-v1','linear-transport-v1':'transport-independent-v1'}
MAX_FILE=128*1024**2; MAX_TOTAL=512*1024**2; MAX_ENTRIES=2048

def require(test,msg):
 if not test: raise ValueError(msg)
def load_json(raw):
 def pairs(seq):
  o={}
  for k,v in seq:
   require(k not in o,f'duplicate JSON key: {k}');o[k]=v
  return o
 def constant(s):raise ValueError('nonfinite JSON '+s)
 return json.loads(raw,object_pairs_hook=pairs,parse_constant=constant)
def assert_finite(o):
 if isinstance(o,float):require(math.isfinite(o),'nonfinite number')
 elif isinstance(o,dict):
  for v in o.values():assert_finite(v)
 elif isinstance(o,list):
  for v in o:assert_finite(v)
def unpack(path):
 with zipfile.ZipFile(path) as z:
  infos=z.infolist();require(0<len(infos)<=MAX_ENTRIES,'invalid ZIP entry count');require(sum(i.file_size for i in infos)<=MAX_TOTAL,'ZIP expanded size exceeds limit')
  out={}
  for i in infos:
   n=i.filename;p=PurePosixPath(n)
   require(not i.is_dir() and not p.is_absolute() and '\\' not in n and ':' not in n and all(x not in ('','.','..') for x in n.split('/')),f'unsafe path: {n}')
   require(n not in out and i.file_size<=MAX_FILE and not i.flag_bits&1 and ((i.external_attr>>16)&0o170000)!=0o120000,f'unsupported ZIP entry: {n}')
   require(n in ('manifest.json','device.json','validation.json','sources.json','thumbnail.png') or re.fullmatch(r'models/[A-Za-z0-9_.-]+\.glb',n),f'unsupported file: {n}')
   out[n]=z.read(i)
  return out

def unique(rows,label):
 m={r['id']:r for r in rows};require(len(m)==len(rows),f'duplicate {label} ID');return m

def tf(p):
 q=np.asarray(p['rotationXYZW'],float);require(abs(np.linalg.norm(q)-1)<1e-6,'quaternion must be unit length');t=np.eye(4);t[:3,:3]=Rotation.from_quat(q).as_matrix();t[:3,3]=p['positionMm'];return t

def validate_glb(b):
 require(len(b)>=20,'GLB too short');magic,ver,length=struct.unpack_from('<4sII',b);require(magic==b'glTF' and ver==2 and length==len(b),'invalid GLB header');n,typ=struct.unpack_from('<I4s',b,12);require(typ==b'JSON' and n%4==0 and 20+n<=len(b),'invalid GLB JSON chunk');g=load_json(b[20:20+n]);require(g.get('asset',{}).get('version')=='2.0' and len(g.get('meshes',[]))>0,'GLB requires glTF 2.0 meshes');require(all('uri' not in v for v in g.get('buffers',[])+g.get('images',[])),'external GLB resources not allowed');offset=20+n
 while offset<len(b):
  require(offset+8<=len(b),'truncated GLB chunk');size,kind=struct.unpack_from('<I4s',b,offset);require(size%4==0 and offset+8+size<=len(b),'invalid GLB chunk length');offset+=8+size
 require(offset==len(b),'invalid GLB length')

def model(d):
 parts=unique(d['parts'],'part');joints=unique(d['joints'],'joint');frames=unique(d['frames'],'frame');root=d['rootPartId'];require(root in parts,'unknown root part');parents={}
 for p in parts.values():tf(p['mesh']['localPose'])
 for j in joints.values():
  require(j['parent'] in parts and j['child'] in parts and j['child']!=root and j['child'] not in parents,'invalid/multiple joint parents');parents[j['child']]=j
  tf(j['origin']);require(abs(np.linalg.norm(j['axis'])-1)<1e-6,f'{j["id"]}: axis must be normalized')
  if j['type'] in ('revolute','prismatic'):
   require('limits' in j,f'{j["id"]}: missing limits');l=j['limits'];require(l['min']<l['max'] and l['min']<=j['home']<=l['max'],'invalid limits/home')
  if j['type']=='fixed':require('mimic' not in j and j['home']==0 and j['offset']==0,'fixed joint must have zero motion')
  if 'mimic' in j:require(j['mimic']['jointId'] in joints and j['mimic']['jointId']!=j['id'],'invalid mimic reference')
 for k in parts:
  seen=set();v=k
  while v!=root:
   require(v not in seen and v in parents,'disconnected/cyclic part graph');seen.add(v);v=parents[v]['parent']
 for j in joints.values():
  seen=set();q=j
  while 'mimic' in q:
   require(q['id'] not in seen,'mimic cycle');seen.add(q['id']);m=joints[q['mimic']['jointId']];require(q['type']==m['type'],'mimic joint type mismatch');q=m
 for f in frames.values():require(f['partId'] in parts,'unknown frame part');tf(f['pose'])
 return parts,joints,frames,parents

def check_refs(d,manifest,files):
 parts,joints,frames,parents=model(d)
 paths={p['mesh']['path'] for p in parts.values()}
 caps=set(manifest['requiredCapabilities']);require(len(caps)==len(manifest['requiredCapabilities']),'duplicate required capability')
 def frame_ref(fid,role=None):require(fid in frames and (role is None or frames[fid]['role']==role),f'bad frame reference: {fid}')
 def joint_ref(jid,typ=None):require(jid in joints and (typ is None or joints[jid]['type']==typ),f'bad joint reference: {jid}')
 def has_role(role):require(any(f['role']==role for f in frames.values()),'missing '+role)
 if manifest['kind']=='robot':
  k=d['kinematics'];c=d['controller'];frame_ref(k['flangeFrameId'],'flange-mount');has_role('base-mount');active={j['id'] for j in joints.values() if j['type']!='fixed' and 'mimic' not in j};require(len(k['jointOrder'])==len(active) and set(k['jointOrder'])==active,'jointOrder must contain exactly all active joints')
  require(all(joints[x]['type'] in ('revolute','prismatic') for x in k['jointOrder']),'reference validator v1 supports finite revolute/prismatic active joints only')
  require(k['solverId']!='scara-v1' or (k['taskSpace']=='position-yaw' and [joints[x]['type'] for x in k['jointOrder']]==['revolute','revolute','prismatic','revolute']),'SCARA requires R-R-P-R position-yaw')
  require(k['solverId']!='serial-chain-v1' or k['taskSpace']=='pose6','serial-chain fixture expects pose6')
  if k['taskSpace']=='position-yaw':tf({'positionMm':[0,0,0],'rotationXYZW':k['yawReferenceXYZW']})
  require({'robot.'+k['solverId'],'controller.'+c['placement']+'-v1','io.digital-v1','mechanical.attach-v1'}<=caps,'missing robot capability declaration')
  ports=unique(c['ports'],'port');require(len(ports)>0,'no ports')
  for p in ports.values():require(p['id'].startswith(p['scope']+'.'),'port scope/id mismatch')
  if c['placement']=='external':paths.add(c['externalModel']['path']);tf(c['externalModel']['localPose'])
  else:require('externalModel' not in c and 'spawnOffsetMm' not in c,'integrated controller cannot declare separate model')
 else:
  b=d['behavior'];bid=b['id'];require(CAPS[bid] in caps,'missing behavior capability');require(d['setup']['profileId']==PROFILES[bid],'setup profile/behavior mismatch')
  if manifest['kind']=='tool':has_role('tool-mount');has_role('tcp');require('mechanical.attach-v1' in caps,'tool needs attachment')
  if bid=='vacuum-v1':
   for fid in b['contactFrameIds']:frame_ref(fid)
  if bid=='parallel-gripper-v1':
   ids=b['jointIds'];require(len(ids)==len(set(ids))==len(b['openValuesMm'])==len(b['closedValuesMm']),'jaw lengths differ');frame_ref(b['captureFrameId']);require(all(x>0 for x in b['captureZoneMm']),'invalid capture zone')
   for i,jid in enumerate(ids):
    joint_ref(jid,'prismatic');l=joints[jid]['limits'];require(l['min']<=b['openValuesMm'][i]<=l['max'] and l['min']<=b['closedValuesMm'][i]<=l['max'],'jaw target outside limit')
  if bid in ('linear-binary-v1','rotary-binary-v1'):
   joint_ref(b['jointId'],'prismatic' if bid=='linear-binary-v1' else 'revolute');l=joints[b['jointId']]['limits'];require(l['min']<=b['offPosition']<=l['max'] and l['min']<=b['onPosition']<=l['max'] and b['offPosition']!=b['onPosition'],'actuator endpoint outside limits')
  if bid=='object-detector-v1':frame_ref(b['frameId'],'detection-origin');require(all(x>0 for x in b['zoneSizeMm']),'invalid detection zone')
  if bid=='linear-transport-v1':frame_ref(b['frameId'],'transport-origin');has_role('support-surface')
  if bid not in ('static-v1','linear-transport-v1'):require('io.digital-v1' in caps,'missing digital capability')
 for p in paths:require(p in files,f'missing mesh {p}');validate_glb(files[p])
 require(paths=={p for p in files if p.startswith('models/')},'unreferenced mesh resources')
 return parts,joints,frames,parents

def fk(d,q,model_data):
 parts,joints,frames,parents=model_data;k=d['kinematics'];require(len(q)==len(k['jointOrder']),'wrong joint vector length');values=dict(zip(k['jointOrder'],q));resolved={}
 def get(j):
  id=j['id']
  if id not in resolved:
   if j['type']=='fixed':v=0
   elif 'mimic' in j:
    m=j['mimic'];v=m['multiplier']*get(joints[m['jointId']])+m['offset']
   else:v=values[id]
   if 'limits' in j:require(j['limits']['min']-1e-8<=v<=j['limits']['max']+1e-8,'joint outside limits')
   resolved[id]=v
  return resolved[id]
 cache={d['rootPartId']:np.eye(4)}
 def link(id):
  if id not in cache:
   j=parents[id];x=j['direction']*get(j)+j['offset'];m=np.eye(4);axis=np.array(j['axis'])
   if j['type'] in ('revolute','continuous'):m[:3,:3]=Rotation.from_rotvec(axis*math.radians(x)).as_matrix()
   elif j['type']=='prismatic':m[:3,3]=axis*x
   cache[id]=link(j['parent'])@tf(j['origin'])@m
  return cache[id]
 # evaluate every link, not only flange, for dependent joint validation
 for id in parts:link(id)
 f=frames[k['flangeFrameId']];return link(f['partId'])@tf(f['pose'])

def error(a,b):return np.linalg.norm(a[:3,3]-b[:3,3]),math.degrees(np.linalg.norm(Rotation.from_matrix(b[:3,:3].T@a[:3,:3]).as_rotvec()))
def verify_robot(d,v,md,run_ik):
 out=[];pt=v['positionToleranceMm'];ot=v['orientationToleranceDeg'];require(pt<=0.1 and ot<=.05,'fixture contract tolerances must be <=0.1 mm, 0.05 degrees')
 for c in v['fk']:
  ep,er=error(fk(d,c['joints'],md),tf(c['expectedFlange']));require(ep<=pt and er<=ot,f'{c["id"]}: FK reference mismatch {ep:.6g}mm/{er:.6g}deg');out.append({'id':c['id'],'positionErrorMm':ep,'orientationErrorDeg':er,'pass':True})
 if not run_ik:return out
 js=md[1];ids=d['kinematics']['jointOrder'];lo=np.array([js[i]['limits']['min'] for i in ids]);hi=np.array([js[i]['limits']['max'] for i in ids]);home=np.array([js[i]['home'] for i in ids]);rng=np.random.default_rng(20261208)
 for c in v['ik']:
  target=tf(c['targetFlange']);seed=np.asarray(c['seed'],float);require(seed.shape==lo.shape and np.all(seed>=lo) and np.all(seed<=hi),'invalid IK seed')
  def residual(q):
   try:a=fk(d,q,md)
   except ValueError:return np.full(6,1e6)
   return np.r_[(a[:3,3]-target[:3,3])/100,Rotation.from_matrix(target[:3,:3].T@a[:3,:3]).as_rotvec()]
  best=(float('inf'),float('inf'));matched=False
  for guess in [seed,home,(lo+hi)/2,*[rng.uniform(lo,hi) for _ in range(4)]]:
   r=least_squares(residual,np.clip(guess,lo+1e-9,hi-1e-9),bounds=(lo,hi),max_nfev=300,xtol=1e-11,ftol=1e-11,gtol=1e-11)
   ep,er=error(fk(d,r.x,md),target)
   if ep+er<best[0]+best[1]:best=(ep,er)
   if ep<=pt and er<=ot:matched=True;break
  require(matched==(c['expected']=='reachable'),f'{c["id"]}: IK result mismatch {best}');out.append({'id':c['id'],'expected':c['expected'],'matched':matched,'positionErrorMm':best[0],'orientationErrorDeg':best[1],'pass':True})
 return out

def validate(path,run_ik=False):
 files=unpack(path);require(all(k in files for k in ('manifest.json','device.json','validation.json','sources.json')),'missing required JSON')
 payload={k:load_json(files[k+'.json']) for k in ['manifest','device','validation','sources']};assert_finite(payload);Draft202012Validator(SCHEMA).validate(payload)
 m,d,v,s=(payload[k] for k in ['manifest','device','validation','sources']);require(path.suffix=='.'+KINDS[m['kind']],'extension/kind mismatch');require(set(m['files'])==set(files)-{'manifest.json'},'resource list differs from ZIP contents')
 for name,digest in m['files'].items():require(hashlib.sha256(files[name]).hexdigest()==digest,f'SHA-256 mismatch {name}')
 require(m['fixture']==(s['status']=='synthetic-fixture'),'fixture/source mismatch');md=check_refs(d,m,files)
 results=verify_robot(d,v,md,run_ik) if m['kind']=='robot' else []
 unique(v['fk'],'FK');unique(v['ik'],'IK');unique(v['behaviorCases'],'behavior case')
 return {'file':path.name,'status':'PASS','kind':m['kind'],'meshCount':len([x for x in files if x.startswith('models/')]),'fkIkChecks':results,'behaviorCasesForStudio':len(v['behaviorCases']),'ikRun':bool(run_ik and m['kind']=='robot')}

def main():
 a=argparse.ArgumentParser(description=__doc__);a.add_argument('paths',nargs='+',type=Path);a.add_argument('--ik',action='store_true',help='also run independent bounded numerical IK; slower');a.add_argument('--json',action='store_true');args=a.parse_args();results=[]
 for p in args.paths:
  try:results.append(validate(p,args.ik))
  except Exception as e:results.append({'file':p.name,'status':'FAIL','error':str(e)[:1000]})
 if args.json:print(json.dumps(results,indent=2,allow_nan=False))
 else:
  for r in results:print(r['status'],r['file'],r.get('error',''))
 return int(any(r['status']=='FAIL' for r in results))
if __name__=='__main__':sys.exit(main())
