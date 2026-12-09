// app.mjs
// umakamon app hosting server
// (C)2025 by KDDI Technology
// Programmed by H.Kodama (D.F.Mac.@TripArts Music)

import fs from 'fs';
import http from 'http';
import express from 'express';
import cors from 'cors';　
import path from 'path';
import auth from 'basic-auth';
import { Server } from "socket.io";
import dt from 'date-utils';
import dotenv from "dotenv";

const fsp = fs.promises;
const dirname = path.dirname(new URL(import.meta.url).pathname);
const LISTEN_IP = "127.0.0.1";
const LISTEN_PORT = Number(process.env.PORT) || 3180;

// プレイ動画。center が録って送ってきたものを MOVIE_DIR に置き、/movie/ のページで見せる。
const MOVIE_DIR = process.env.MOVIE_DIR || path.join(dirname, "movies");
const MOVIE_KEEP_HOURS = Number(process.env.MOVIE_KEEP_HOURS) || 24;   // これより古い動画は消す
const MOVIE_MAX_BYTES = "80mb";
const MOVIE_ID = /^[0-9a-f]{24}$/;
const MOVIE_EXTS = ["mp4", "webm"];
const MOVIE_CLEAN_MS = 10 * 60 * 1000;

let webServer;
let io;
let app;
let interval;
let prevSeconds = -1;
let prevDiv = -1;
const DIV_NUM = 6;

dotenv.config();

function log(str){
  var dt = new Date();
  let datetime = dt.toFormat("YYYY-MM-DD HH24:MI:SS");
  console.log("["+datetime+"] "+(str));
}

try {
  await runExpressApp();
  await runWebServer();
  runSocketServer();
  startAggregateInterval();
  cleanMovies();
  setInterval(cleanMovies, MOVIE_CLEAN_MS);
} catch (err) {
  console.error(err);
}

// 動画を保存する。できたら true
async function saveMovie(id, ext, body){
  try{
    await fsp.mkdir(MOVIE_DIR, {recursive: true});
    let tmp = path.join(MOVIE_DIR, id+".tmp");
    await fsp.writeFile(tmp, body);
    await fsp.rename(tmp, path.join(MOVIE_DIR, id+"."+ext));
    return true;
  }catch(err){
    console.error("saveMovie failed:", err.message);
    return false;
  }
}

// ID の動画のファイルの場所。無ければ null
async function findMovie(id){
  if(!MOVIE_ID.test(String(id))) return null;
  for(let ext of MOVIE_EXTS){
    let file = path.join(MOVIE_DIR, id+"."+ext);
    let st = await fsp.stat(file).catch(()=>null);
    if((st != null) && st.isFile()) return file;
  }
  return null;
}

// 古い動画を消す
async function cleanMovies(){
  let names = await fsp.readdir(MOVIE_DIR).catch(()=>null);
  if(names == null) return;
  let limit = Date.now() - (MOVIE_KEEP_HOURS * 60 * 60 * 1000);
  for(let name of names){
    if(!/^[0-9a-f]{24}\.(mp4|webm|tmp)$/.test(name)) continue;
    let file = path.join(MOVIE_DIR, name);
    let st = await fsp.stat(file).catch(()=>null);
    if((st != null) && (st.mtimeMs < limit)){
      await fsp.unlink(file).catch(()=>null);
      log("movie : "+name+" removed (older than "+MOVIE_KEEP_HOURS+"h)");
    }
  }
}

function basicAuth(req, res, next){
  const user = auth(req);
  const validUser = process.env.BASIC_USER;
  const validPass = process.env.BASIC_PASS;
  if (!user || user.name !== validUser || user.pass !== validPass) {
    res.set("WWW-Authenticate", 'Basic realm="Protected Area"');
    return res.status(401).send("Authentication required.");
  }
  next();
}

async function runExpressApp() {
  app = express();
  app.use(express.urlencoded({ extended: true , limit: '10mb'}));
  app.use(express.json({ extended: true , limit: '10mb'}));
  app.use(cors());
  // プレイ動画の受け取り(center から。BASIC 認証の内側)
  app.get('/center/api/config',basicAuth,(req,res)=>{
    res.json({publicUrl: process.env.PUBLIC_URL || ""});
  });
  app.put('/center/api/movie/:id',basicAuth,express.raw({type: ()=>true, limit: MOVIE_MAX_BYTES}),async (req,res)=>{
    let id = req.params.id;
    let type = String(req.headers["content-type"] || "");
    let ext = (type.indexOf("webm") >= 0)? "webm" : "mp4";
    if(!MOVIE_ID.test(id) || !Buffer.isBuffer(req.body) || (req.body.length == 0)){
      res.status(400).json({ok:false});
      return;
    }
    let ok = await saveMovie(id, ext, req.body);
    log("movie : "+id+"."+ext+" "+req.body.length+" bytes "+(ok ? "saved" : "FAILED"));
    res.status(ok ? 200 : 500).json({ok:ok});
  });
  // プレイ動画の配信(だれでも。ID を知っている人だけがたどり着ける)
  app.get('/movie/file/:id',async (req,res)=>{
    let file = await findMovie(req.params.id);
    if(file == null){
      res.status(404).end();
      return;
    }
    if(req.query.dl != undefined){
      res.download(file, "umakamon2-"+req.params.id.slice(0, 6)+path.extname(file));
    }else{
      res.sendFile(file);
    }
  });
  app.use('/center',basicAuth,express.static('./www/center'));
  app.use('/',express.static('./www'));
}

async function runWebServer() {
  webServer = http.createServer(app);
  webServer.on('error', (err) => {
    console.error('starting web server failed:', err.message);
  });

  await new Promise((resolve) => {
    webServer.listen(LISTEN_PORT, () => {
      console.log('server is running PORT:'+LISTEN_PORT);
      resolve();
    });
  });
}

let cons = {};      // connectionの一覧を管理するMAP  key = socket.id
let clients = {};   // clientの一覧を管理するMAP      key = socket.id
let masters = {};   // masterの一覧を管理するMAP      key = socket.id
let users = {};     // userの一覧を管理するMAP        key = userid

let snapshots = [];    // userランキングの集計用 (30分リングバッファ)
let minuteDeltas = {};  // 1分間のscore増加分蓄積用
let masterScores = {};  // masterスコアの集計用

function runSocketServer(){
  io = new Server(webServer, {path:"/ws"});
  io.on("connection",(socket)=>{
    log("new connection : "+socket.id);

    cons[socket.id] = {id:socket.id};

    socket.on("register",(data,callback)=>{
      console.log("register=");
      console.dir(data);
      log("register : "+socket.id);
      let userid = null;
      if(data.userid == null){ // new user
        userid = genUserId();
      }else{
        if(data.userid in users){
          // overwrite user data
          userid = data.userid;
        }else{
          console.log("invalid user id : "+data.userid);
          userid = genUserId();
        }
      }
      clients[socket.id] = {userid:userid};
      if(!(userid in users)){
        users[userid] = {};
      }
      if(data.name != null){
        users[userid].name = data.name;
      }
      if(data.icon != null){
        users[userid].icon = data.icon;
      }
      if(users[userid].score == undefined || users[userid].score == null){
        users[userid].score = 0;
      }
      callback({
        ok:true,
        userid:userid,
        name:users[userid].name,
        icon:users[userid].icon,
        score:users[userid].score
      });
      let len = getUserNum();
      for(let key in clients){
        io.to(key).emit("clients",len);
      }
      for(let key in masters){
        io.to(key).emit("clients",len);
      }
    });

    socket.on("master",(data)=>{
      log("master : "+data);
      masters[socket.id] = {id:socket.id};
      let len = getUserNum();
      io.to(socket.id).emit("clients",len);
    });

    socket.on("push",(data,callback)=>{
      log("push : "+data);
      let score = null;
      if(socket.id in masters){
        console.log("push from master.");
        // ToDo score 更新処理
      }else{
        if(socket.id in clients){
          let userid = clients[socket.id].userid;
          console.log("push from client. userid="+userid);
          let index = Number(data);
          let delta = getScore(index);
          users[userid].score = users[userid].score + delta
          minuteDeltas[userid] = (minuteDeltas[userid] || 0) + delta;
          score = users[userid].score;
          for(let key in masters){
            let sendData = {
              name:users[userid].name,
              icon:users[userid].icon,
              score:delta,
              index:index
            };
            io.to(key).emit("push",sendData);
          }
        }else{
          console.log("push from unregisterd user.");
        }
      }
      console.log("score="+score);
      callback({ok:true,score:score});
    });

    socket.on("getRanking",(data,callback)=>{
      const userid = clients[socket.id].userid;
      const { ranking, position } = getRankingAndPosition(userid);
      const top3 = ranking.slice(0, 3);
      const payload = {
        users:top3,
        myRank: position
      };
      callback(payload);
    });

    socket.on("updateCenterScore",(data,callback)=>{
    // "master" 複数発行できるが基本1台という想定なので、得点は上書きする。
      masterScores[""+data.time] = data; // data = {time:time, score:score}
      const scores = calcMasterRanking(data.time);
      callback(scores);
    });

    socket.on("getCenterScores",(data,callback)=>{
      const scores = calcMasterRanking();
      callback(scores.scores);
    })

    socket.on("getRankingFromMaster",(data,callback)=>{
      const ranking = getRanking();
      const top3 = ranking.slice(0, 3);
      const payload = {
        users:top3
      };
      callback(payload);
    });

    socket.on("disconnect",(data)=>{
      log("disconnected : "+socket.id);
      let user = cons[socket.id].user;
      delete cons[socket.id];
      if(socket.id in clients){
        delete clients[socket.id];
        let len = getUserNum();
        for(let key in clients){
          io.to(key).emit("clients",len);
        }
        for(let key in masters){
          io.to(key).emit("clients",len);
        }
      }
      if(socket.id in masters){
        delete masters[socket.id];
      }
    });
  });
}

function genUserId(){
  while(true){
    let id = generateId(8);
    if(id in users){
      continue;
    }
    return(id);
  }
}

function generateId(length = 8) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%&_.";

  let result = "";
  for (let i = 0; i < length; i++) {
    const idx = Math.floor(Math.random() * chars.length);
    result += chars[idx];
  }
  return result;
}

function getScore(num){
  let score = 0;
  switch(num){
  case 0:
  case 1:
  case 2:
  case 3:
  case 4:
  case 5:
  case 6:
  case 7:
    score = 5+Math.floor(Math.random()*5);
    break;
  }
  return score;
}

function startAggregateInterval(){
  interval = setInterval((e)=>{
    const now = new Date();
    const seconds = now.getSeconds();
    console.log("interval sec="+seconds);
//    if(prevSeconds > seconds){
//      console.log("update ranking");
//      calcScore();
//      broadcast30minRanking();
//    }
    const div = seconds % DIV_NUM;
    if(prevDiv > div){
      console.log("update ranking");
      calcScore();
      broadcast30minRanking();
    }
    prevDiv = div;
    prevSeconds = seconds;
  },1000);
}

function get30minRanking() {
  const recent = snapshots.slice(-300);
  let totals = {};

  for (const snap of recent) {
    for (const [userid, delta] of Object.entries(snap.deltas)) {
      totals[userid] = (totals[userid] || 0) + delta;
    }
  }
  return totals;
}

function calcScore() {
  const snap = {
    timestamp: Date.now(),
    deltas: { ...minuteDeltas }
  };
  snapshots.push(snap);
  if (snapshots.length > 300) snapshots.shift();
  minuteDeltas = {};
}

function getRankingAndPosition(_userid) {
  const totals = get30minRanking();
  let ranking = Object.entries(totals).map(([userid, score]) => ({
    userid,
    score,
    name: users[userid]?.name ?? "",
    icon: users[userid]?.icon ?? ""
  }));
  ranking.sort((a, b) => b.score - a.score);
  const position = ranking.findIndex(r => r.userid === _userid);
  return {
    ranking,            // 全ランキング
    position: position >= 0 ? position + 1 : null  // 見つかったら順位、いなければ null
  };
}

function getRanking() {
  const totals = get30minRanking();
  let ranking = Object.entries(totals).map(([userid, score]) => ({
    userid,
    score,
    name: users[userid]?.name ?? "",
    icon: users[userid]?.icon ?? ""
  }));
  ranking.sort((a, b) => b.score - a.score);
  return ranking;
}

function broadcast30minRanking() {
  for (const socketid in clients) {
    const userid = clients[socketid].userid;
    const { ranking, position } = getRankingAndPosition(userid);
    const top3 = ranking.slice(0, 3);
    const payload = {
      users:top3,
      myRank: position
    };
    io.to(socketid).emit("rankingUpdate",payload);
  }
  for (const socketid in masters) {
    const ranking = getRanking();
    const top3 = ranking.slice(0, 3);
    const payload = {users:top3};
    io.to(socketid).emit("rankingUpdate",payload);
  }
}

function getUserNum(){
  let users = {};
  for(let sid in clients){
    const userid = clients[sid].userid;
    users[userid] = userid;
  }
  return Object.keys(users).length;
}

function calcMasterRanking(time){
  let _rank = null;
  let scores = Object.values(masterScores).sort((a,b)=>b.score-a.score);
  if((time != undefined)&&(time != null)){
    for(let cnt=0;cnt<scores.length;cnt++){
      if(scores[cnt].time == time){
        _rank = cnt+1;
        break;
      }
    }
  }
  let _scores10 = scores.slice(0, 10);
  return {scores:_scores10,rank:_rank};
}