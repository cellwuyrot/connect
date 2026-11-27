/* Populate a new, disposable local *_test database. Never use real data. */
const db = new URL(process.env.DATABASE_URL || '');
if (!['127.0.0.1', 'localhost'].includes(db.hostname) || !db.pathname.endsWith('_test')) throw Error('Requires a disposable local *_test database');
const {PrismaClient} = require('@prisma/client');
const bcrypt = require('bcryptjs');
const p = new PrismaClient();
(async () => {
 const pw=await bcrypt.hash('UX-example-2026!',10);
 await p.user.createMany({data:[{id:'ux-anna',email:'anna@example.test',username:'anna_ux',name:'Анна Смирнова',password:pw,emailVerified:true,tosAccepted:true},{id:'ux-max',email:'max@example.test',username:'max_ux',name:'Максим',password:pw,emailVerified:true,tosAccepted:true},{id:'ux-lena',email:'lena@example.test',username:'lena_ux',name:'Елена',password:pw,emailVerified:true,tosAccepted:true}]});
 await p.friendship.create({data:{senderId:'ux-anna',receiverId:'ux-max',status:'ACCEPTED'}});
 await p.group.create({data:{id:'ux-group',name:'Близкий круг',description:'Общее пространство для друзей и команды',ownerId:'ux-anna',members:{create:[{userId:'ux-anna',role:'OWNER'},{userId:'ux-max',role:'MEMBER'},{userId:'ux-lena',role:'MEMBER'}]},channels:{create:[{id:'ux-general',name:'общение',type:'TEXT',sortOrder:0},{id:'ux-plans',name:'планы',type:'TEXT',sortOrder:1},{id:'ux-voice',name:'Встреча',type:'VOICE',sortOrder:2}]}}});
 let t=Date.now(); await p.message.createMany({data:[{channelId:'ux-general',userId:'ux-max',content:'Всем привет! Как насчёт встречи в пятницу?',createdAt:new Date(t-3600000)},{channelId:'ux-general',userId:'ux-lena',content:'Отличная идея. Могу после шести 😊',createdAt:new Date(t-2400000)},{channelId:'ux-general',userId:'ux-anna',content:'Давайте! Скину детали ближе к вечеру.',createdAt:new Date(t-1200000)}]});
 await p.directConversation.create({data:{id:'ux-dm',user1Id:'ux-anna',user2Id:'ux-max',kind:'PERSONAL',lastMessageAt:new Date(t-300000),messages:{create:[{userId:'ux-max',content:'Привет! Посмотрела фотографии с поездки?',createdAt:new Date(t-1800000)},{userId:'ux-anna',content:'Да, очень красивые! Давай поделимся с остальными.',createdAt:new Date(t-900000)},{userId:'ux-max',content:'Хорошо, отправлю сегодня вечером.',createdAt:new Date(t-300000)}]}}});
 console.log('Synthetic UX fixture created');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>p.$disconnect());
