import os,json,math,zipfile,hashlib,copy,io
from pathlib import Path
import numpy as np
import trimesh
from scipy.spatial.transform import Rotation as R
from jsonschema import Draft202012Validator
import cadquery as cq
BASE=Path(__file__).resolve().parents[1]
VERSION='1.0.0'
KIND_EXT={'robot':'issrobot','tool':'isstool','actuator':'issactuator','sensor':'isssensor','transport':'isstransport'}
CAPS=['robot.serial-chain-v1','robot.scara-v1','controller.integrated-v1','controller.external-v1','tool.static-v1','tool.vacuum-v1','tool.parallel-gripper-v1','actuator.linear-binary-v1','actuator.rotary-binary-v1','sensor.object-detector-v1','transport.linear-v1','mechanical.attach-v1','io.digital-v1']

def dump(v): return (json.dumps(v,indent=2,ensure_ascii=False,allow_nan=False)+'\n').encode()
def save(p,v): p.write_bytes(dump(v))
def obj(props,req=None,extra=False): return {'type':'object','properties':props,'required':list(props) if req is None else req,'additionalProperties':extra}
def arr(s,n=None,minn=None):
 d={'type':'array','items':s}
 if n is not None:d.update(minItems=n,maxItems=n)
 if minn is not None:d['minItems']=minn
 return d
S={'type':'string','minLength':1}; ID={'type':'string','pattern':'^[A-Za-z0-9_.:-]+$'}; N={'type':'number'}; P={'type':'number','exclusiveMinimum':0}; NONNEG={'type':'number','minimum':0}; BOOL={'type':'boolean'}
def enum(*v): return {'enum':list(v)}
def const(v):return {'const':v}
def ref(s):return {'$ref':'#/$defs/'+s}
V=arr(N,3); Q=arr(N,4); POSE=obj({'positionMm':V,'rotationXYZW':Q}); LIMIT=obj({'min':N,'max':N}); MESH=obj({'path':{'type':'string','pattern':'^models/[A-Za-z0-9_.-]+\\.glb$'},'localPose':ref('pose')})
FRAME=obj({'id':ID,'partId':ID,'role':enum('base-mount','support-surface','flange-mount','tool-mount','tcp','moving-end','fixture-mount','detection-origin','transport-origin'),'interfaceId':ID,'pose':ref('pose')})
PART=obj({'id':ID,'mesh':ref('mesh')})
JOINT=obj({'id':ID,'parent':ID,'child':ID,'type':enum('fixed','revolute','continuous','prismatic'),'origin':ref('pose'),'axis':V,'direction':enum(-1,1),'offset':N,'limits':ref('limits'),'home':N,'mimic':obj({'jointId':ID,'multiplier':N,'offset':N})},['id','parent','child','type','origin','axis','direction','offset','home'])
PORT=obj({'id':ID,'label':S,'scope':enum('controller','tool'),'direction':enum('input','output'),'signal':const('digital'),'default':BOOL})
CTRL=obj({'profileId':ID,'placement':enum('integrated','external'),'ports':arr(ref('port'),minn=1),'externalModel':ref('mesh'),'spawnOffsetMm':V},['profileId','placement','ports'])
CTRL['allOf']=[{'if':{'properties':{'placement':const('external')}},'then':{'required':['externalModel','spawnOffsetMm']}}]
KIN=obj({'solverId':enum('serial-chain-v1','scara-v1'),'taskSpace':enum('pose6','position-yaw'),'jointOrder':arr(ID,minn=1),'flangeFrameId':ID,'yawReferenceXYZW':Q},['solverId','taskSpace','jointOrder','flangeFrameId'])
KIN['allOf']=[{'if':{'properties':{'taskSpace':const('position-yaw')}},'then':{'required':['yawReferenceXYZW']}}]
BEHAVIOR_VARIANTS={
 'static-v1':obj({'id':const('static-v1')}),
 'vacuum-v1':obj({'id':const('vacuum-v1'),'contactFrameIds':arr(ID,minn=1),'captureDistanceMm':P,'maxNormalAngleDeg':{'type':'number','minimum':0,'maximum':180},'activeOn':BOOL}),
 'parallel-gripper-v1':obj({'id':const('parallel-gripper-v1'),'jointIds':arr(ID,minn=2),'openValuesMm':arr(N,minn=2),'closedValuesMm':arr(N,minn=2),'captureZoneMm':V,'captureFrameId':ID,'speedMmPerSec':P,'activeOn':BOOL}),
 'linear-binary-v1':obj({'id':const('linear-binary-v1'),'jointId':ID,'offPosition':N,'onPosition':N,'speed':P,'activeOn':BOOL}),
 'rotary-binary-v1':obj({'id':const('rotary-binary-v1'),'jointId':ID,'offPosition':N,'onPosition':N,'speed':P,'activeOn':BOOL}),
 'object-detector-v1':obj({'id':const('object-detector-v1'),'frameId':ID,'zoneSizeMm':V,'activeOn':BOOL}),
 'linear-transport-v1':obj({'id':const('linear-transport-v1'),'frameId':ID,'lengthMm':P,'widthMm':P,'heightToleranceMm':P,'speedMmPerSec':P,'endBehavior':const('stop-at-end')})}
SETUP=obj({'profileId':enum('robot-v1','tool-static-v1','tool-one-do-v1','actuator-one-do-v1','sensor-one-di-v1','transport-independent-v1')})
DEFS={'pose':POSE,'limits':LIMIT,'mesh':MESH,'frame':FRAME,'part':PART,'joint':JOINT,'port':PORT,'controller':CTRL,'kinematics':KIN,'setup':SETUP,'behavior':{'oneOf':list(BEHAVIOR_VARIANTS.values())}}
DEVICE=obj({'rootPartId':ID,'parts':arr(ref('part'),minn=1),'joints':arr(ref('joint')),'frames':arr(ref('frame'),minn=1),'kinematics':ref('kinematics'),'controller':ref('controller'),'behavior':ref('behavior'),'setup':ref('setup')},['rootPartId','parts','joints','frames','setup'])
DEFS['device']=DEVICE
MANIFEST=obj({'schemaVersion':const(VERSION),'packageId':ID,'packageVersion':{'type':'string','pattern':'^[0-9]+\\.[0-9]+\\.[0-9]+$'},'kind':enum(*KIND_EXT),'manufacturer':S,'model':S,'fixture':BOOL,'description':S,'requiredCapabilities':arr(enum(*CAPS),minn=1),'files':{'type':'object','minProperties':3,'additionalProperties':{'type':'string','pattern':'^[0-9a-f]{64}$'}}})
DEFS['manifest']=MANIFEST
FK=obj({'id':ID,'joints':arr(N,minn=1),'expectedFlange':ref('pose')})
IK=obj({'id':ID,'seed':arr(N,minn=1),'targetFlange':ref('pose'),'expected':enum('reachable','unreachable')})
VALIDATION=obj({'positionToleranceMm':P,'orientationToleranceDeg':P,'fk':arr(FK),'ik':arr(IK),'behaviorCases':arr(obj({'id':ID,'initial':{'type':'object'},'event':{'type':'object'},'expected':{'type':'object'}}))})
DEFS['validation']=VALIDATION
SOURCE=obj({'status':enum('synthetic-fixture','manufacturer-reference','independently-measured'),'note':S,'license':S,'references':arr(S)})
DEFS['sources']=SOURCE
ROOT=obj({'manifest':ref('manifest'),'device':ref('device'),'validation':ref('validation'),'sources':ref('sources')})
conditions=[]
for kind in KIND_EXT:
    b={'robot':None,'tool':['static-v1','vacuum-v1','parallel-gripper-v1'],'actuator':['linear-binary-v1','rotary-binary-v1'],'sensor':['object-detector-v1'],'transport':['linear-transport-v1']}[kind]
    if kind=='robot': then={'properties':{'device':{'required':['kinematics','controller'],'not':{'required':['behavior']},'properties':{'setup':{'properties':{'profileId':const('robot-v1')}}}},'validation':{'properties':{'fk':{'minItems':3},'ik':{'minItems':2}}}}}
    else: then={'properties':{'device':{'required':['behavior'],'not':{'anyOf':[{'required':['kinematics']},{'required':['controller']}]},'properties':{'behavior':{'properties':{'id':{'enum':b}}},'setup':{'properties':{'profileId':{'enum':{'tool':['tool-static-v1','tool-one-do-v1'],'actuator':['actuator-one-do-v1'],'sensor':['sensor-one-di-v1'],'transport':['transport-independent-v1']}[kind]}}}}},'validation':{'properties':{'behaviorCases':{'minItems':1}}}}}
    conditions.append({'if':{'properties':{'manifest':{'properties':{'kind':const(kind)}}}},'then':then})
SCHEMA={'$schema':'https://json-schema.org/draft/2020-12/schema',**ROOT,'$defs':DEFS,'allOf':conditions}
Draft202012Validator.check_schema(SCHEMA)
save(BASE/'schemas/package.schema.json',SCHEMA)
for k in KIND_EXT:
 s=copy.deepcopy(SCHEMA); s['allOf'].append({'properties':{'manifest':{'properties':{'kind':const(k)}}}});save(BASE/f'schemas/{k}.schema.json',s)

# Geometry: created in mm Z-up, then converted to glTF metres Y-up. No proprietary assets.
I=[0,0,0,1]
def pose(x=(0,0,0),q=I):return {'positionMm':list(x),'rotationXYZW':list(q)}
def frame(id,part,role,p=(0,0,0),q=I,iface='none'):return dict(id=id,partId=part,role=role,interfaceId=iface,pose=pose(p,q))
def joint(id,pa,ch,kind,xyz,axis,lo,hi,home=0,direction=1,offset=0):return dict(id=id,parent=pa,child=ch,type=kind,origin=pose(xyz),axis=list(axis),direction=direction,offset=offset,limits={'min':lo,'max':hi},home=home)
def box(size,center,col):
 m=trimesh.creation.box(extents=size);m.apply_translation(center);m.visual.face_colors=col;return m
def cyl(rad,h,center,col,axis=(0,0,1)):
 m=trimesh.creation.cylinder(radius=rad,height=h,sections=32); m.apply_transform(trimesh.geometry.align_vectors([0,0,1],axis));m.apply_translation(center);m.visual.face_colors=col;return m
blue=[49,105,173,255]; gray=[179,187,194,255]; dark=[53,66,79,255]; silver=[213,220,226,255]; orange=[224,149,43,255]
def glb(*meshes):
 sc=trimesh.Scene(); mat=np.array([[.001,0,0,0],[0,0,.001,0],[0,-.001,0,0],[0,0,0,1]])
 for i,m in enumerate(meshes):
  m=m.copy();m.apply_transform(mat);sc.add_geometry(m,geom_name=f'component_{i}',node_name=f'component_{i}')
 return sc.export(file_type='glb')
def mesh(path):return {'path':path,'localPose':pose()}
def make_parts(geoms):return [dict(id=k,mesh=mesh(f'models/{k}.glb')) for k in geoms]
def package(name,kind,device,geoms,validation,caps,description,extra=None):
 files={f'models/{k}.glb':glb(*v) for k,v in geoms.items()}
 if extra:files.update(extra)
 src={'status':'synthetic-fixture','note':'Original synthetic engineering test fixture. Not a commercial manufacturer model; geometry, dimensions and I/O are illustrative. No third-party CAD.','license':'CC0-1.0','references':[]}
 files.update({'device.json':dump(device),'validation.json':dump(validation),'sources.json':dump(src)})
 manifest={'schemaVersion':VERSION,'packageId':'iss.fixture.'+name.lower(),'packageVersion':'1.0.0','kind':kind,'manufacturer':'ISS Test Fixture','model':name,'fixture':True,'description':description,'requiredCapabilities':caps,'files':{k:hashlib.sha256(v).hexdigest() for k,v in sorted(files.items())}}
 Draft202012Validator(SCHEMA).validate({'manifest':manifest,'device':device,'validation':validation,'sources':src})
 path=BASE/'packages'/f'{name}.{KIND_EXT[kind]}'
 with zipfile.ZipFile(path,'w',zipfile.ZIP_DEFLATED) as z:
  for k,v in sorted({**files,'manifest.json':dump(manifest)}.items()):z.writestr(k,v)
 return path

# IDs must be unambiguous and friendly: controller.DI1 etc.
def ports():return [dict(id=f'{scope}.{prefix}{i}',label=f'{prefix}{i}',scope=scope,direction=direction,signal='digital',default=False) for scope,ns in [('controller',4),('tool',2)] for direction,prefix in [('input','DI'),('output','DO')] for i in range(1,ns+1)]
# Independent reference formulas: explicit Rx/Ry/Rz chain (not using generic package joint traversal).
def rz(d):a=np.deg2rad(d);c,s=np.cos(a),np.sin(a);return np.array([[c,-s,0],[s,c,0],[0,0,1]])
def ry(d):a=np.deg2rad(d);c,s=np.cos(a),np.sin(a);return np.array([[c,0,s],[0,1,0],[-s,0,c]])
def rx(d):a=np.deg2rad(d);c,s=np.cos(a),np.sin(a);return np.array([[1,0,0],[0,c,-s],[0,s,c]])
def p_ref(q):
 a,b,c,d,e,f=q;b=10-b
 A=rz(a);B=A@ry(b);C=B@ry(c);W=C@rx(d)@ry(e)@rx(f)
 p=np.array([0,0,140])+B@np.array([250,0,0])+C@np.array([220,0,0])+W@np.array([80,0,0])
 return pose(np.round(p,10).tolist(),R.from_matrix(W@ry(90)).as_quat().tolist())
def scara_ref(q):
 a,b,h,d=q;A=rz(a);B=rz(a+b);p=A@np.array([180,0,0])+B@np.array([160,0,0])+np.array([0,0,220-h-30]);return pose(np.round(p,10).tolist(),R.from_matrix(rz(a+b+d)@rx(180)).as_quat().tolist())
def robot_val(fn,qs,seeds,far):
 return {'positionToleranceMm':0.1,'orientationToleranceDeg':0.05,'fk':[{'id':f'FK{i+1:02}','joints':q,'expectedFlange':fn(q)} for i,q in enumerate(qs)],'ik':[{'id':f'IK{i+1:02}','seed':seed,'targetFlange':fn(q),'expected':'reachable'} for i,(q,seed) in enumerate(zip(qs[1:],seeds))]+[{'id':'IK_UNREACHABLE','seed':qs[0],'targetFlange':pose(far,fn(qs[0])['rotationXYZW']),'expected':'unreachable'}],'behaviorCases':[]}
qY90=R.from_euler('y',90,degrees=True).as_quat().tolist();qX180=R.from_euler('x',180,degrees=True).as_quat().tolist()
# six axis fixture: separate link frames, real 6R, J2 inversion and offset deliberate
ge={'base':[cyl(70,35,[0,0,17.5],dark),cyl(46,105,[0,0,87.5],gray)],'j1':[cyl(49,45,[0,0,0],blue)],'j2':[cyl(40,65,[0,0,0],blue,[0,1,0]),box([250,55,65],[125,0,0],gray)],'j3':[cyl(35,60,[0,0,0],blue,[0,1,0]),box([220,48,50],[110,0,0],gray)],'j4':[cyl(30,42,[0,0,0],blue,[1,0,0])],'j5':[cyl(25,40,[0,0,0],gray,[0,1,0])],'j6':[cyl(22,80,[40,0,0],silver,[1,0,0]),cyl(35,8,[76,0,0],dark,[1,0,0])]}
js=[joint('J1','base','j1','revolute',[0,0,140],[0,0,1],-170,170,0),joint('J2','j1','j2','revolute',[0,0,0],[0,1,0],-110,110,20,-1,10),joint('J3','j2','j3','revolute',[250,0,0],[0,1,0],-145,145,45),joint('J4','j3','j4','revolute',[220,0,0],[1,0,0],-180,180,10),joint('J5','j4','j5','revolute',[0,0,0],[0,1,0],-120,120,-35),joint('J6','j5','j6','revolute',[0,0,0],[1,0,0],-180,180,15)]
qs=[[0,20,45,10,-35,15],[25,35,65,-20,40,30],[-40,60,20,35,-45,-30],[80,-15,-55,45,30,-60],[-75,80,-35,-70,55,80],[10,0,0,0,0,0]]
seeds=[[20,30,55,-10,30,20],[-35,55,30,25,-35,-20],[70,-10,-45,35,20,-50],[-70,75,-30,-60,45,70],[5,5,-5,5,5,-5]]
ctrl={'profileId':'fixture-external-v1','placement':'external','ports':ports(),'externalModel':mesh('models/controller.glb'),'spawnOffsetMm':[400,-300,0]}
d={'rootPartId':'base','parts':make_parts(ge),'joints':js,'frames':[frame('base_mount','base','base-mount',iface='support.generic'),frame('flange','j6','flange-mount',[80,0,0],qY90,'fixture.flange.35')],'kinematics':{'solverId':'serial-chain-v1','taskSpace':'pose6','jointOrder':[j['id'] for j in js],'flangeFrameId':'flange'},'controller':ctrl,'setup':{'profileId':'robot-v1'}}
package('Fixture_6R_External','robot',d,ge,robot_val(p_ref,qs,seeds,[2000,0,100]),['robot.serial-chain-v1','controller.external-v1','mechanical.attach-v1','io.digital-v1'],'6-axis serial robot; external controller; synthetic reference, not CR5.',{'models/controller.glb':glb(box([180,140,250],[0,0,125],dark),box([85,8,45],[0,-72,190],gray))})
# SCARA fixture: R R P R, mm for prismatic; flange down
ge={'base':[cyl(65,35,[0,0,17.5],dark),cyl(38,185,[0,0,127.5],gray)],'arm1':[box([180,55,40],[90,0,0],gray),cyl(34,45,[0,0,0],blue)],'arm2':[box([160,48,36],[80,0,0],gray),cyl(29,42,[0,0,0],blue)],'slide':[cyl(12,125,[0,0,50],silver)],'wrist':[cyl(23,30,[0,0,-15],dark)]}
js=[joint('J1','base','arm1','revolute',[0,0,220],[0,0,1],-150,150,0),joint('J2','arm1','arm2','revolute',[180,0,0],[0,0,1],-145,145,45),joint('J3','arm2','slide','prismatic',[160,0,0],[0,0,-1],0,120,40),joint('J4','slide','wrist','revolute',[0,0,0],[0,0,1],-180,180,0)]
qs=[[0,45,40,0],[30,65,60,-25],[-60,30,10,50],[70,-50,90,10],[-30,-75,115,75],[0,0,0,0]];seeds=[[25,60,50,-20],[-50,25,15,45],[65,-45,80,5],[-25,-65,110,65],[5,5,5,-5]]
d={'rootPartId':'base','parts':make_parts(ge),'joints':js,'frames':[frame('base_mount','base','base-mount',iface='support.generic'),frame('flange','wrist','flange-mount',[0,0,-30],qX180,'fixture.flange.35')],'kinematics':{'solverId':'scara-v1','taskSpace':'position-yaw','jointOrder':[j['id'] for j in js],'flangeFrameId':'flange','yawReferenceXYZW':qX180},'controller':{'profileId':'fixture-integrated-v1','placement':'integrated','ports':ports()},'setup':{'profileId':'robot-v1'}}
package('Fixture_SCARA_Integrated','robot',d,ge,robot_val(scara_ref,qs,seeds,[2000,0,100]),['robot.scara-v1','controller.integrated-v1','mechanical.attach-v1','io.digital-v1'],'R-R-P-R SCARA; integrated virtual controller. Synthetic, not M1 Pro.')

def val(cases):return {'positionToleranceMm':.1,'orientationToleranceDeg':.05,'fk':[],'ik':[],'behaviorCases':cases}
def case(id,initial,event,expected):return dict(id=id,initial=initial,event=event,expected=expected)
def dev(ge,js,frames,b,profile):return {'rootPartId':'body','parts':make_parts(ge),'joints':js,'frames':frames,'behavior':b,'setup':{'profileId':profile}}
# Tools flange mount +Z into tool, working point +Z
ge={'body':[cyl(30,8,[0,0,4],dark),cyl(10,30,[0,0,23],silver),cyl(16,12,[0,0,44],blue)]}
d=dev(ge,[],[frame('mount','body','tool-mount',iface='fixture.flange.35'),frame('tcp','body','tcp',[0,0,50]),frame('contact','body','fixture-mount',[0,0,50])],{'id':'vacuum-v1','contactFrameIds':['contact'],'captureDistanceMm':5,'maxNormalAngleDeg':20,'activeOn':True},'tool-one-do-v1')
package('Fixture_Vacuum_1DO','tool',d,ge,val([case('vacuum_capture',{'bound':True,'do':False,'productDistanceMm':2,'normalAngleDeg':0},{'do':True},{'active':True,'holdsProduct':True}),case('vacuum_release',{'bound':True,'do':True,'holdsProduct':True},{'do':False},{'active':False,'holdsProduct':False}),case('vacuum_unbound',{'bound':False},{'do':True},{'active':False,'holdsProduct':False})]),['tool.vacuum-v1','mechanical.attach-v1','io.digital-v1'],'One-DO vacuum tool with one capture point.')
ge={'body':[cyl(30,8,[0,0,4],dark),box([70,36,40],[0,0,28],blue)],'left':[box([10,18,42],[0,0,21],silver)],'right':[box([10,18,42],[0,0,21],silver)]}
js=[joint('jawL','body','left','prismatic',[-12,0,48],[-1,0,0],0,15,15),joint('jawR','body','right','prismatic',[12,0,48],[1,0,0],0,15,15)]
d=dev(ge,js,[frame('mount','body','tool-mount',iface='fixture.flange.35'),frame('tcp','body','tcp',[0,0,78]),frame('capture','body','fixture-mount',[0,0,78])],{'id':'parallel-gripper-v1','jointIds':['jawL','jawR'],'openValuesMm':[15,15],'closedValuesMm':[0,0],'captureZoneMm':[50,24,35],'captureFrameId':'capture','speedMmPerSec':50,'activeOn':True},'tool-one-do-v1')
package('Fixture_Gripper_1DO','tool',d,ge,val([case('gripper_close_empty',{'bound':True,'do':False,'joints':[15,15],'productPresent':False},{'do':True,'elapsedSec':0.3},{'joints':[0,0],'active':True}),case('gripper_open',{'bound':True,'do':True,'joints':[0,0]},{'do':False,'elapsedSec':0.3},{'joints':[15,15],'active':False,'holdsProduct':False})]),['tool.parallel-gripper-v1','mechanical.attach-v1','io.digital-v1'],'Parallel gripper with two prismatic jaws controlled by one DO.')
# cylinder +X extension, root bottom on ground
ge={'body':[box([120,40,40],[60,0,20],blue),box([8,45,45],[116,0,22.5],dark)],'rod':[cyl(7,95,[-47.5,0,0],silver,[1,0,0]),cyl(14,8,[0,0,0],dark,[1,0,0])]}
js=[joint('slide','body','rod','prismatic',[120,0,22.5],[1,0,0],0,80)]
d=dev(ge,js,[frame('base_mount','body','base-mount',iface='support.generic'),frame('moving_end','rod','moving-end',[4,0,0],qY90,'fixture.generic')],{'id':'linear-binary-v1','jointId':'slide','offPosition':0,'onPosition':80,'speed':100,'activeOn':True},'actuator-one-do-v1')
package('Fixture_Cylinder_80mm','actuator',d,ge,val([case('extend_60',{'bound':True,'joint':0,'configuredTravel':60},{'do':True,'elapsedSec':0.25},{'joint':25}),case('extend_complete',{'bound':True,'joint':0,'configuredTravel':60},{'do':True,'elapsedSec':1},{'joint':60}),case('retract',{'bound':True,'joint':60,'configuredTravel':60},{'do':False,'elapsedSec':0.6},{'joint':0})]),['actuator.linear-binary-v1','mechanical.attach-v1','io.digital-v1'],'80 mm max linear actuator, configurable travel, 100 mm/s.')
ge={'body':[cyl(46,40,[0,0,20],blue)],'rotor':[cyl(36,12,[0,0,6],silver),box([44,10,6],[22,0,15],orange)]}
js=[joint('turn','body','rotor','revolute',[0,0,40],[0,0,1],0,90)]
d=dev(ge,js,[frame('base_mount','body','base-mount',iface='support.generic'),frame('moving_end','rotor','moving-end',[0,0,12],iface='fixture.generic')],{'id':'rotary-binary-v1','jointId':'turn','offPosition':0,'onPosition':90,'speed':90,'activeOn':True},'actuator-one-do-v1')
package('Fixture_Rotary_90deg','actuator',d,ge,val([case('rotate',{'bound':True,'joint':0,'configuredTravel':60},{'do':True,'elapsedSec':0.5},{'joint':45}),case('rotate_complete',{'bound':True,'joint':0,'configuredTravel':60},{'do':True,'elapsedSec':1},{'joint':60})]),['actuator.rotary-binary-v1','mechanical.attach-v1','io.digital-v1'],'90 degree rotary actuator, configurable travel, 90 deg/s.')
# sensor facing +X local, zone frame axes +X length +Y width +Z height; center offset along +X half
ge={'body':[box([40,24,32],[0,0,16],blue),box([4,20,26],[22,0,16],dark)]}
d=dev(ge,[],[frame('base_mount','body','base-mount',iface='support.generic'),frame('detect','body','detection-origin',[24,0,16])],{'id':'object-detector-v1','frameId':'detect','zoneSizeMm':[100,40,40],'activeOn':True},'sensor-one-di-v1')
package('Fixture_Object_Sensor','sensor',d,ge,val([case('inside',{'bound':True,'productCenterInDetectionFrameMm':[50,0,0]},{'evaluate':True},{'detected':True,'di':True}),case('outside',{'bound':True,'productCenterInDetectionFrameMm':[110,0,0]},{'evaluate':True},{'detected':False,'di':False}),case('reverse_polarity',{'bound':True,'activeOn':False,'productCenterInDetectionFrameMm':[50,0,0]},{'evaluate':True},{'detected':True,'di':False})]),['sensor.object-detector-v1','io.digital-v1'],'Simple object detection with digital input mapping.')
# conveyor top z=100, path x -300...+300, top center y=0
ge={'body':[box([600,180,12],[0,0,94],dark),box([600,12,30],[0,-96,85],gray),box([600,12,30],[0,96,85],gray),*[box([20,20,79],[x,y,39.5],silver) for x in [-260,260] for y in [-75,75]]]}
d=dev(ge,[],[frame('base_mount','body','base-mount',iface='support.generic'),frame('path','body','transport-origin',[-300,0,100]),frame('support','body','support-surface',[0,0,100],iface='support.generic')],{'id':'linear-transport-v1','frameId':'path','lengthMm':600,'widthMm':180,'heightToleranceMm':3,'speedMmPerSec':100,'endBehavior':'stop-at-end'},'transport-independent-v1')
package('Fixture_Conveyor_600mm','transport',d,ge,val([case('travel',{'pathPositionMm':50,'configuredTravelMm':500,'speedMmPerSec':100,'running':True},{'elapsedSec':2},{'pathPositionMm':250}),case('end_stop',{'pathPositionMm':450,'configuredTravelMm':500,'speedMmPerSec':100,'running':True},{'elapsedSec':2},{'pathPositionMm':500}),case('pause',{'pathPositionMm':50,'configuredTravelMm':500,'speedMmPerSec':100,'running':False},{'elapsedSec':2},{'pathPositionMm':50})]),['transport.linear-v1'],'Independent linear transport, +X path, stops at configured end.')
# STEP CAD fixtures: mm dimensions; table has top at 750 mm, object 40x40x30
solids=[cq.Workplane('XY').box(800,600,30,centered=(True,True,False)).translate((0,0,720)).val()]+[cq.Workplane('XY').box(40,40,720,centered=(True,True,False)).translate((x,y,0)).val() for x in [-360,360] for y in [-260,260]]
table=cq.Compound.makeCompound(solids)
cq.exporters.export(table,str(BASE/'geometry/Fixture_Table_800x600x750.step'))
cq.exporters.export(cq.Workplane('XY').box(40,40,30,centered=(True,True,False)),str(BASE/'geometry/Fixture_Workpiece_40x40x30.step'))
for p in sorted((BASE/'geometry').glob('*.step')):
 s=cq.importers.importStep(str(p)).val(); b=s.BoundingBox();print(p.name, [b.xlen,b.ylen,b.zlen], 'zmin',b.zmin)
print('packages',[(p.name,p.stat().st_size) for p in sorted((BASE/'packages').glob('*'))])
