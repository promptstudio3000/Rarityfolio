import sys, collections, hashlib
import numpy as np
import onnx
from onnx import numpy_helper, TensorProto
path = sys.argv[1]
raw = open(path,'rb').read()
print('file bytes', len(raw), 'sha256', hashlib.sha256(raw).hexdigest()[:16])
m = onnx.load_model_from_string(raw)
print('ir_version', m.ir_version, 'producer', m.producer_name, m.producer_version)
print('opsets', [(o.domain or 'ai.onnx', o.version) for o in m.opset_import])
g = m.graph
def shp(vi):
    t = vi.type.tensor_type
    return TensorProto.DataType.Name(t.elem_type), [d.dim_param or d.dim_value for d in t.shape.dim]
print('inputs', [(i.name,)+shp(i) for i in g.input if i.name not in {x.name for x in g.initializer}])
print('outputs', [(o.name,)+shp(o) for o in g.output])
hist = collections.Counter(n.op_type for n in g.node)
print('nodes', len(g.node))
for k,v in hist.most_common(): print('  %-22s %d' % (k, v))
dom = collections.Counter(n.domain or 'ai.onnx' for n in g.node)
print('domains', dict(dom))
tot = 0; bytype = collections.Counter(); sizes=[]
for init in g.initializer:
    a = numpy_helper.to_array(init)
    tot += a.size; bytype[str(a.dtype)] += a.size; sizes.append((a.size, init.name, a.shape))
print('initializers', len(g.initializer), 'params', tot, 'by dtype', dict(bytype))
sizes.sort(reverse=True)
for s in sizes[:8]: print('  big', s)
# conv details
convs = [n for n in g.node if n.op_type=='Conv']
inits = {i.name: i for i in g.initializer}
kinds = collections.Counter()
for n in convs:
    at = {a.name: a for a in n.attribute}
    w = inits.get(n.input[1])
    wshape = tuple(w.dims) if w is not None else None
    group = at['group'].i if 'group' in at else 1
    ks = tuple(at['kernel_shape'].ints) if 'kernel_shape' in at else None
    st = tuple(at['strides'].ints) if 'strides' in at else (1,1)
    kind = 'dw' if (wshape and group == wshape[0] and group>1) else ('grp' if group>1 else 'std')
    kinds[(kind, ks, st)] += 1
print('conv kinds (kind,kernel,stride): count')
for k,v in sorted(kinds.items(), key=lambda x:-x[1]): print('  ', k, v)
# other attrs of interest
for n in g.node:
    if n.op_type in ('Resize','Upsample','ConvTranspose','Pad','Slice','Gather','Reshape','Transpose','Split','Concat','Softmax','Sigmoid','HardSigmoid','HardSwish','Clip','Relu','Mul','Add','Exp','MaxPool','AveragePool','GlobalAveragePool','MatMul','Gemm','LayerNormalization','Shape','Cast','Where','ScatterND','TopK','NonMaxSuppression'):
        pass
others = [n for n in g.node if n.op_type not in ('Conv','Relu','Add','Mul','Clip','HardSwish','HardSigmoid','Sigmoid','Concat')]
print('non-trivial nodes:')
for n in others[:60]:
    at = {a.name: (a.s.decode() if a.type==3 else (a.i if a.type==2 else (list(a.ints) if a.type==7 else (a.f if a.type==1 else '?')))) for a in n.attribute}
    print('  ', n.op_type, n.name[:50], at, list(n.input)[:4], '->', list(n.output)[:2])
# Activation layout summary: sequence of op types around
print('first 40 ops:', [n.op_type for n in g.node[:40]])
print('last 40 ops:', [n.op_type for n in g.node[-40:]])
print('metadata', {p.key: p.value[:80] for p in m.metadata_props})
