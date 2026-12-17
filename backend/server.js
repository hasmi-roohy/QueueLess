require('dotenv').config();
const express=require('express'), mongoose=require('mongoose'), bcrypt=require('bcryptjs'), jwt=require('jsonwebtoken'), crypto=require('crypto'), path=require('path');
const app=express();
if(process.env.NODE_ENV==='production') app.set('trust proxy',1);
app.use(require('helmet')({contentSecurityPolicy:false}));
app.use(express.json({limit:'16kb'}));
app.use('/api',require('express-rate-limit').rateLimit({windowMs:60000,limit:180}));
const S=mongoose.Schema, oid=S.Types.ObjectId;
const Org=mongoose.model('Organization',new S({name:{type:String,required:true,maxlength:100}},{timestamps:true}));
const User=mongoose.model('User',new S({organizationId:{type:oid,required:true},email:{type:String,unique:true,required:true},passwordHash:String},{timestamps:true}));
const Service=mongoose.model('Service',new S({organizationId:{type:oid,index:true,required:true},name:{type:String,required:true,maxlength:100},slug:{type:String,unique:true},open:{type:Boolean,default:true},minutes:{type:Number,min:1,max:120,default:5},nextNumber:{type:Number,default:0}},{timestamps:true}));
const entrySchema=new S({organizationId:oid,serviceId:{type:oid,required:true},number:Number,publicId:{type:String,unique:true},secretHash:String,status:{type:String,enum:['waiting','serving','completed','skipped','cancelled'],default:'waiting'}},{timestamps:true});
entrySchema.index({serviceId:1,number:1},{unique:true});
entrySchema.index({serviceId:1,status:1,number:1});
entrySchema.index({serviceId:1},{unique:true,partialFilterExpression:{status:'serving'}});
const Entry=mongoose.model('QueueEntry',entrySchema);
const wrap=f=>(req,res,next)=>Promise.resolve(f(req,res)).catch(next);
const fail=(status,message)=>Object.assign(new Error(message),{status});
const str=(v,max=100)=>typeof v==='string'?v.trim().slice(0,max):'';
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const token=u=>jwt.sign({sub:String(u._id),org:String(u.organizationId)},process.env.JWT_SECRET,{expiresIn:'8h'});
function auth(req,res,next){try{req.user=jwt.verify((req.headers.authorization||'').replace(/^Bearer /,''),process.env.JWT_SECRET);next()}catch{next(fail(401,'Please sign in'))}}
const api=express.Router();app.use('/api/v1',api);
api.get('/health',(q,r)=>{const ok=mongoose.connection.readyState===1;r.status(ok?200:503).json({ok})});
api.post('/auth/register',wrap(async(q,r)=>{const name=str(q.body.name),email=str(q.body.email,254).toLowerCase(),password=q.body.password;if(!name||!/^\S+@\S+\.\S+$/.test(email)||typeof password!=='string'||password.length<8||Buffer.byteLength(password)>72)throw fail(400,'Enter organization, valid email and password (8–72 bytes)');const passwordHash=await bcrypt.hash(password,12);let u;await mongoose.connection.transaction(async session=>{const [o]=await Org.create([{name}],{session});[u]=await User.create([{organizationId:o._id,email,passwordHash}],{session})});r.status(201).json({token:token(u)})}));
api.post('/auth/login',wrap(async(q,r)=>{const u=await User.findOne({email:str(q.body.email,254).toLowerCase()});if(!u||typeof q.body.password!=='string'||!await bcrypt.compare(q.body.password,u.passwordHash))throw fail(401,'Invalid credentials');r.json({token:token(u)})}));
api.get('/auth/me',auth,wrap(async(q,r)=>r.json(await Org.findById(q.user.org).select('name'))));
api.get('/services',auth,wrap(async(q,r)=>r.json(await Service.find({organizationId:q.user.org}))));
api.post('/services',auth,wrap(async(q,r)=>{const name=str(q.body.name),minutes=Number(q.body.minutes||5);if(!name||!Number.isInteger(minutes)||minutes<1||minutes>120)throw fail(400,'Invalid service');r.status(201).json(await Service.create({name,minutes,organizationId:q.user.org,slug:crypto.randomUUID()}))}));
async function service(q){const s=await Service.findOne({_id:q.params.id,organizationId:q.user.org});if(!s)throw fail(404,'Service not found');return s}
api.patch('/services/:id',auth,wrap(async(q,r)=>{const s=await service(q);if(typeof q.body.open==='boolean')s.open=q.body.open;await s.save();r.json(s)}));
api.get('/services/:id/queue',auth,wrap(async(q,r)=>{const s=await service(q);const [recent,active,waiting]=await Promise.all([Entry.find({serviceId:s._id}).select('number status createdAt updatedAt').sort({number:-1}).limit(200),Entry.findOne({serviceId:s._id,status:'serving'}).select('number status'),Entry.countDocuments({serviceId:s._id,status:'waiting'})]);r.json({recent,active,waiting})}));
api.post('/services/:id/next',auth,wrap(async(q,r)=>{const s=await service(q);if(await Entry.exists({serviceId:s._id,status:'serving'}))throw fail(409,'Complete or skip the current token first');const e=await Entry.findOneAndUpdate({serviceId:s._id,status:'waiting'},{$set:{status:'serving'}},{sort:{number:1},new:true});r.json(e?{number:e.number,status:e.status}:null)}));
api.post('/services/:id/current/:action',auth,wrap(async(q,r)=>{const s=await service(q);const status={complete:'completed',skip:'skipped'}[q.params.action];if(!status)throw fail(400,'Invalid action');if(!mongoose.isValidObjectId(q.body.entryId))throw fail(400,'Current entry ID required');const e=await Entry.findOneAndUpdate({_id:q.body.entryId,serviceId:s._id,status:'serving'},{$set:{status}},{new:true});if(!e)throw fail(409,'No active token');r.json({number:e.number,status})}));
api.get('/public/services/:slug',wrap(async(q,r)=>{const s=await Service.findOne({slug:q.params.slug});if(!s)throw fail(404,'Queue not found');r.json({name:s.name,open:s.open,minutes:s.minutes,waiting:await Entry.countDocuments({serviceId:s._id,status:'waiting'}),serving:(await Entry.findOne({serviceId:s._id,status:'serving'}))?.number||null})}));
api.post('/public/services/:slug/tokens',wrap(async(q,r)=>{const secret=q.body?.secret,publicId=q.body?.publicId;if(typeof secret!=='string'||!/^[0-9a-f]{64}$/.test(secret)||typeof publicId!=='string'||!/^[0-9a-f-]{36}$/.test(publicId))throw fail(400,'Invalid token credentials');const existing=await Entry.findOne({publicId,secretHash:hash(secret)});if(existing){const service=await Service.findOne({_id:existing.serviceId,slug:q.params.slug});if(!service)throw fail(409,'Token belongs to another queue');return r.json({publicId,number:existing.number})}let e;await mongoose.connection.transaction(async session=>{const s=await Service.findOneAndUpdate({slug:q.params.slug,open:true},{$inc:{nextNumber:1}},{new:true,session});if(!s)throw fail(409,'Queue unavailable');[e]=await Entry.create([{organizationId:s.organizationId,serviceId:s._id,number:s.nextNumber,publicId,secretHash:hash(secret)}],{session})});r.status(201).json({publicId,number:e.number})}));
async function customer(q){const e=await Entry.findOne({publicId:q.params.id,secretHash:hash(q.headers['x-token-secret']||'')});if(!e)throw fail(404,'Token not found');return e}
api.get('/public/tokens/:id',wrap(async(q,r)=>{const e=await customer(q),s=await Service.findById(e.serviceId);const ahead=e.status==='waiting'?await Entry.countDocuments({serviceId:e.serviceId,$or:[{status:'waiting',number:{$lt:e.number}},{status:'serving'}]}):0;r.json({number:e.number,status:e.status,ahead,estimatedMinutes:ahead*s.minutes,service:s.name})}));
api.delete('/public/tokens/:id',wrap(async(q,r)=>{const e=await customer(q);const result=await Entry.updateOne({_id:e._id,status:'waiting'},{$set:{status:'cancelled'}});if(!result.modifiedCount)throw fail(409,'Only waiting tokens can be cancelled');r.json({ok:true})}));
app.use('/api',(q,r)=>r.status(404).json({message:'Endpoint not found'}));
app.use(express.static(path.join(__dirname,'../frontend/dist')));
app.get('*',(q,r)=>r.sendFile(path.join(__dirname,'../frontend/dist/index.html')));
app.use((e,q,r,n)=>{const status=e.status||(e.code===11000?409:e.name==='CastError'||e.name==='ValidationError'?400:500);if(status===500)console.error(e.message);r.status(status).json({message:status===500?'Server error':e.code===11000?'Conflicting request or duplicate record':e.message})});
async function start(){if(!process.env.MONGODB_URI||!process.env.JWT_SECRET||process.env.JWT_SECRET.length<32)throw Error('Configure MONGODB_URI and JWT_SECRET (32+ characters)');await mongoose.connect(process.env.MONGODB_URI,{dbName:'queueless'});await Promise.all([Org.init(),User.init(),Service.init(),Entry.init()]);app.listen(process.env.PORT||5000,'0.0.0.0')}
start().catch(e=>{console.error(e.message);process.exit(1)});
