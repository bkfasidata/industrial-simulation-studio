#!/usr/bin/env python3
from pathlib import Path
import tempfile,zipfile,json,hashlib,copy,sys
from validate_package import validate,ROOT
p=ROOT/'packages/Fixture_6R_External.issrobot'
with zipfile.ZipFile(p) as z: original={n:z.read(n) for n in z.namelist()}
def j(b):return json.loads(b)
def rewrite(files, name, change, rehash=True):
 o=j(files[name]);change(o);files[name]=json.dumps(o).encode()
 if name!='manifest.json' and rehash:
  m=j(files['manifest.json']);m['files'][name]=hashlib.sha256(files[name]).hexdigest();files['manifest.json']=json.dumps(m).encode()
def missing(files):
 del files['models/j1.glb'];rewrite(files,'manifest.json',lambda m:m['files'].pop('models/j1.glb'))
def hash_wrong(files):files['models/j1.glb']+=b'x'
def traversal(files):files['../bad.txt']=b'x'
def version(files):rewrite(files,'manifest.json',lambda m:m.update(schemaVersion='99.0.0'))
def joint_cycle(files):rewrite(files,'device.json',lambda d:d['joints'][0].update(parent='j2'))
def solver(files):rewrite(files,'device.json',lambda d:d['kinematics'].update(solverId='unknown-solver'))
def ports(files):rewrite(files,'device.json',lambda d:d['controller']['ports'].append(copy.deepcopy(d['controller']['ports'][0])))
def fk(files):rewrite(files,'validation.json',lambda d:d['fk'][0]['expectedFlange']['positionMm'].__setitem__(0,9999))
results=[]
with tempfile.TemporaryDirectory() as t:
 for name,fn in [('missing_mesh',missing),('bad_hash',hash_wrong),('zip_traversal',traversal),('unknown_version',version),('joint_cycle',joint_cycle),('unknown_solver',solver),('duplicate_port',ports),('wrong_fk_reference',fk)]:
  f=original.copy();fn(f);path=Path(t)/(name+'.issrobot')
  with zipfile.ZipFile(path,'w',zipfile.ZIP_DEFLATED) as z:
   for n,b in f.items():z.writestr(n,b)
  try:validate(path);results.append({'test':name,'status':'FAIL','message':'invalid package accepted'})
  except Exception as e:results.append({'test':name,'status':'PASS','message':str(e).split('\n')[0]})
print(json.dumps(results,indent=2));sys.exit(any(r['status']=='FAIL' for r in results))
