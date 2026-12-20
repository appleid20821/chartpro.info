
# ID telegram @detroitsali 

from flask import Flask, request
from order import CoinexPerpetualApi, access_id, secret_key
from bing import getPositions, placeOrder, leverage_change
from futureskocoin import Futurekucoin
from flask_sqlalchemy import SQLAlchemy
from binance.client import Client
from coinex.coinex import CoinEx
from kucoin.client import Trade
from kucoin.client import User
from ast import literal_eval
import mexc_future
import requests
import telebot
import config
import json
import time
#version-12

TOKEN = config.token_telegram
tb = telebot.TeleBot(TOKEN)
chat_id = config.chat_id
chat_id_channel = config.chat_id_channel

# coinex
coinex = CoinEx(config.COINEX_ACCESS_ID, config.COINEX_SECRET)
api = CoinexPerpetualApi(access_id, secret_key)

# kucoin
api_kucoin = Futurekucoin()
client = Trade(key=config.api_keys, secret=config.api_secrets, passphrase=config.api_passphrases, is_sandbox=False,
               url='')
clientts = User(config.api_keys, config.api_secrets, config.api_passphrases)

# binance
# binance = Client(config.api_keyb, config.api_secretb)

#bingx


#MEXC
client_mexc = mexc_future.HTTP(api_key = config.api_key_mexc, api_secret = config.api_secret_mexc)

copy_traiding = False
dca_traiding = False

app = Flask(__name__)

# server config

SQLALCHEMY_DATABASE_URI = "mysql+mysqlconnector://{username}:{password}@{hostname}/{databasename}".format(
    username=config.username_database,
    password=config.password_database,
    hostname=config.hostname_database,
    databasename=config.databasename_database,
)
app.config["SQLALCHEMY_DATABASE_URI"] = SQLALCHEMY_DATABASE_URI
app.config["SQLALCHEMY_POOL_RECYCLE"] = 299
# app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = Falseyey

db = SQLAlchemy(app)


class Spots(db.Model):
    __tablename__ = "Spots"

    id = db.Column(db.Integer, primary_key=True)
    position_lot = db.Column(db.String(64))
    name_curency = db.Column(db.String(20))
    timeframe = db.Column(db.String(20))
    net_price = db.Column(db.Float())
    net_dollar = db.Column(db.Float())


class Dca(db.Model):
    __tablename__ = "Dca"

    id = db.Column(db.Integer, primary_key=True)
    position_lot = db.Column(db.String(64))
    name_curency = db.Column(db.String(20))
    timeframe = db.Column(db.String(20))
    net_price = db.Column(db.Float())
    net_dollar = db.Column(db.Float())


class KSpots(db.Model):
    __tablename__ = "KSpots"

    id = db.Column(db.Integer, primary_key=True)
    position_lot = db.Column(db.String(64))
    name_curency = db.Column(db.String(20))
    timeframe = db.Column(db.String(20))
    net_price = db.Column(db.Float())
    net_dollar = db.Column(db.Float())


class KDca(db.Model):
    __tablename__ = "KDca"

    id = db.Column(db.Integer, primary_key=True)
    position_lot = db.Column(db.String(64))
    name_curency = db.Column(db.String(20))
    timeframe = db.Column(db.String(20))
    net_price = db.Column(db.Float())
    net_dollar = db.Column(db.Float())



@app.route("/", methods=['GET', 'POST'])
def sali():
    if request.method == 'GET':
        return "<p>Hi Robo is ready ...</p>"
    else:
        try:
            data = request.data
            my_dict = literal_eval(data.decode('utf-8'))
            c = my_dict.index("{")
            b = my_dict[c:]
            result = json.loads(b)
            if result['exchange'] == 'COINEX':
                return webhook(result)
            elif result['exchange'] == 'KUCOIN':
                return hello(result)
            elif result['exchange'] == 'BINGX':
                return bingx(result)
            elif result['exchange'] == 'MEXC':
                return mexc(result)
            else:
                return None
        except:
            text = "Error ba in ID dar Telegram tamas begirid @detroitsali"
            if chat_id != 0:
                tb.send_message(chat_id, text)
                return None
            else:
                return None

    
        # data = json.loads(request.data)
        # for i,j in data.items():
            # if i == 'plain':
                # print(j)
        # try:
            # heade = data['headers']['subject']
            # print(heade.index("passphrase"))
            # c = heade.index("{")
            # b = heade[c:]
            # dmtt = json.loads(b)
            # if dmtt['exchange'] == 'COINEX':
                # return webhook(dmtt)
            # elif dmtt['exchange'] == 'KUCOIN':
                # return hello(dmtt)
            # elif dmtt['exchange'] == 'BINANCE':
                # return binance_futures(dmtt)
            # elif dmtt['exchange'] == 'BINGX':
                # return bingx(dmtt)
        # except:
            # return {
                        # "ok": "nice try but not enough"
                    # }

@app.route("/telegram", methods=['POST'])
def tele():
    data = request.data
    try:
        strs = data.decode("utf-8")
        tb.send_message(chat_id_channel, strs)
        return {"OK":"200"}
    except:
        return {"error":"chat_id channel is wrong"}



@app.route("/mexc", methods=['POST'])
def mexc(dmt=None):

    if dmt != None:
        data = dmt
    else:
        data = json.loads(request.data)


    list_crypto_of_mexc = {"BTCUSDT.P": "BTC_USDT", "ETHUSDT.P": "ETH_USDT", "LTCUSDT.P": "LTC_USDT",
                             "LUNAUSDT.P": "LUNA_USDT", "CFXUSDT.P": "CFX_USDT",
                             "VRAUSDT.P": "VRA_USDT", "LDOUSDT.P": "LDO_USDT", "API3USDT.P": "API3_USDT",
                             "SKLUSDT.P": "SKL_USDT", "KLAUSDT.P": "KLA_USDT", "ADAUSDT.P": "ADA_USDT",
                             "SNXUSDT.P": "SNX_USDT", "CELUSDT.P": "CEL_USDT", "RVNUSDT.P": "RVNA_USDT",
                             "BONKUSDT.P": "BONK_USDT", "FLOWUSDT.P": "FLOW_USDT", "RUNEUSDT.P": "RUNE_USDT",
                             "DASHUSDT.P": "DASH_USDT", "ANKRUSDT.P": "ANKR_USDT", "XLMUSDT.P": "XLM_USDT",
                             "SOLUSDT.P": "SOL_USDT","COTIUSDT.P": "COTI_USDT",
                             "SHIBUSDT.P": "SHIB_USDT", "FTMUSDT.P": "FTM_USDT", "AVAXUSDT.P": "AVAX_USDT",
                             "HTRUSDT.P": "HTR_USDT",
                             "STRONGUSDT.P": "STRONG_USDT", "PEOPLEUSDT.P": "PEOPLE_USDT", "MATICUSDT.P": "MATIC_USDT",
                             "ALICEGUSDT.P": "ALICE_USDT", "ARUSDT.P": "AR_USDT", "XTZUSDT.P": "XTZ_USDT",
                             "ATOMUSDT.P": "ATOM_USDT",
                             "SUSHIUSDT.P": "SUSHI_USDT", "KSMEUSDT.P": "KSM_USDT", "ONTUSDT.P": "ONT_USDT",
                             "ENSUSDT.P": "ENS_USDT", "CRVUSDT.P": "CRV_USDT", "KAVAUSDT.P": "KAVA_USDT",
                             "ONTUSDT.P": "ONT_USDT", "IOSTUSDT.P": "IOST_USDT", "LRCUSDT.P": "LRC_USDT",
                             "NERUSDT.P": "NER_USDT", "FILUSDT.P": "FIL_USDT", "BATUSDT.P": "BAT_USDT",
                             "DYDXUSDT.P": "DYDX_USDT", "EOSUSDT.P": "EOS_USDT", "TRXUSDT.P": "TRX_USDT",
                             "ZRXUSDT.P": "ZRX_USDT", "OMGUSDT.P": "OMG_USDT", "STORJUSDT.P": "STORJ_USDT",
                             "GMTUSDT.P": "GMT_USDT", "GALUSDT.P": "GAL_USDT", "ROSEUSDT.P": "ROSE_USDT",
                             "1INCHUSDT.P": "1INCH_USDT", "IOTXUSDT.P": "IOTX_USDT", "BCHUSDT.P": "BCH_USDT",
                             "CHZUSDT.P": "CHZ_USDT", "HBARUSDT.P": "HBAR_USDT", "YFIUSDT.P": "YFI_USDT",
                             "KNCUSDT.P": "KNC_USDT", "CELUSDT.P": "CEL_USDT", "THETAUSDT.P": "THETA_USDT",
                             "ENJUSDT.P": "ENJ_USDT", "ZILUSDT.P": "ZIL_USDT", "FLMUSDT.P": "FLM_USDT",
                             "AAVEUSDT.P": "AAVE_USDT", "GRTUSDT.P": "GRT_USDT", "APTUSDT.P": "APT_USDT",
                             "GALAUSDT.P": "GALA_USDT", "MASKUSDT.P": "MASK_USDT", "NEARUSDT.P": "NEAR_USDT",
                             "KCSUSDT.P": "KCS_USDT",
                             "LINKUSDT.P": "LINK_USDT", "BNBUSDT.P": "BNB_USDT",
                             "CROUSDT.P": "CRO_USDT", "DOTUSDT.P": "DOT_USDT", "BOSONUSDT.P": "BOSON_USDT",
                             "SANDUSDT.P": "SAND_USDT",
                             "WAVESUSDT.P": "WAVES_USDT", "ROSEUSDT.P": "ROSE_USDT", "RNDRUSDT.P": "RNDR_USDT",
                             "SDAOUSDT.P": "SDAO_USDT",
                             "ZECUSDT.P": "ZEC_USDT", "ETCUSDT.P": "ETC_USDT", "ANCUSDT.P": "ANC_USDT",
                             "RUNEUSDT.P": "RUNE_USDT", "APEUSDT.P": "APE_USDT",
                             "MOVRUSDT.P": "MOVR_USDT",
                             "XRPUSDT.P": "XRP_USDT", "TELUSDT.P": "TEL_USDT", "JASMYUSDT.P": "JASMY_USDT",
                             "DOGEUSDT.P": "DOGE_USDT",
                             "PYRUSDT.P": "PYR_USDT", "MANAUSDT.P": "MANA_USDT", "ONEUSDT.P": "ONE_USDT",
                             "CELRUSDT.P": "CELR_USDT", "ANTUSDT.P": "ANT_USDT", "C98USDT.P": "C98_USDT",
                             "ALGOUSDT.P": "ALGO_USDT",
                             "ELONUSDT.P": "ELON_USDT", "FLUXUSDT.P": "FLUX_USDT", "IMXUSDT.P": "IMX_USDT",
                             "VETUSDT.P": "VET_USDT",
                             "RMRKUSDT.P": "RMRK_USDT", "OPUSDT.P": "OP_USDT"}


    def copy_trade(data):
        # fill url_client with URL server your client example like this 'http://example.com', ...
        url_client = []
        if copy_traiding == True:
            if url_client != []:
                data_sending = data
                url_sending = url_client
                for i in url_client:
                    return requests.post(i, data_sending)
            else:
                pass
        else:
            pass

    def getposition_vol(symbol):
        a = client_mexc.open_positions(symbol)
        # x = json.loads(a.decode('utf-8'))
        b = float(a['data'][0]['holdVol'])
        return b
        

    def change_vol(vol_to_dollar):
        if vol_to_dollar > 1:
            return int(round(vol_to_dollar,0))
        else:
            x = str(vol_to_dollar)
            for i in x:
                if i != '0' and i != '.':
                    c = i
                    break
            l = x.find(c)
            z = l -1
            return round(vol_to_dollar, z)

    if data['passphrase'] != config.PASSPHRASE_Spot:
        if data['passphrase'] != config.PASSPHRASE_future:
            if data['passphrase'] != config.PASSPHRASE_Spot_grid:
                return {
                    "error": "sorry you can't send anything"
                }

    # open position buy future
    if data['passphrase'] == config.PASSPHRASE_future:
        if data['strategy']['order_action'] == "buy" and data['strategy']['position_size'] != 0:
            if data['strategy']['message'] == "future_BUY" or data['strategy']['message'] == "future_BUY_SELL":
                try:
                    try:
                        time_frame = data['strategy']['TimeFrame']
                        crypto_close_f = data['ticker']
                        order_price_now = data['strategy']['order_price']

                        for b, n in list_crypto_of_mexc.items():
                            if b == crypto_close_f:
                                crypto_close_f = n
                                break

                        vol_dollars_buy = getposition_vol(crypto_close_f)

                        print(client_mexc.order(symbol=crypto_close_f, vol=vol_dollars_buy, side=2, type=5))
                    except:
                        pass
                        
                    time.sleep(2)

                    crypto_buy_f = data['ticker']
                    lot_buy_f = abs(data['strategy']['position_size'])
                    levrage_position_buy = int(data['strategy']['leverage'])
                    time_frame = data['strategy']['TimeFrame']
                    order_price_now_buy = data['strategy']['order_price']

                    vol_to_dollars = ((lot_buy_f / order_price_now_buy) * (levrage_position_buy))
                    volume_dollars = change_vol(vol_to_dollars)

                    for z, y in list_crypto_of_mexc.items():
                        if z == crypto_buy_f:
                            crypto_buy_f = y
                            break
                        else:
                            pass

                    
                    #change leverage
                    print(client_mexc.change_leverage(open_type = 2, leverage = levrage_position_buy, symbol = crypto_buy_f, position_type = 1))
                    
                    time.sleep(1)
                    
                    print(client_mexc.order(symbol=crypto_buy_f, vol=volume_dollars, side=1, type=5))

                    text = "open buy future mexc {}, tedad {}, time {}, price {}".format(crypto_buy_f, volume_dollars, time_frame, order_price_now_buy)
                    if chat_id != 0:
                        tb.send_message(chat_id, text)
                        return data
                    else:
                        return data
                except:
                    return {
                            "error": "something its wrong in buy-futures mexc"
                        }

    # Close position buy future
        if data['strategy']['order_action'] == "sell" and data['strategy']['position_size'] <= 0:
            if data['strategy']['message'] == "future_BUY" or data['strategy']['message'] == "future_BUY_SELL":
                if data['strategy']['position_size'] < 0 and data['strategy']['message'] == "future_BUY_SELL":
                    pass
                else:
                    try:
                        time_frame = data['strategy']['TimeFrame']
                        crypto_close_f = data['ticker']
                        order_price_now = data['strategy']['order_price']

                        for b, n in list_crypto_of_mexc.items():
                            if b == crypto_close_f:
                                crypto_close_f = n
                                break

                        vol_dollars_buy = getposition_vol(crypto_close_f)

                        print(client_mexc.order(symbol=crypto_close_f, vol=vol_dollars_buy, side=4, type=5))

                        # copy_trade(data=data)

                        text = "close buy future mexc {}, time {}, price{}".format(crypto_close_f, time_frame, order_price_now)
                        if chat_id != 0:
                            tb.send_message(chat_id, text)
                            return data
                        else:
                            return data
                    except:
                        return {
                                "error": "something its wrong in close-buy-futures mexc"
                            }

    # Open position sell future
        if data['strategy']['order_action'] == "sell" and data['strategy']['position_size'] != 0:
            if data['strategy']['message'] == "future_SELL" or data['strategy']['message'] == "future_BUY_SELL":
                try:
                    try:
                        time_frame = data['strategy']['TimeFrame']
                        crypto_close_f = data['ticker']
                        order_price_now = data['strategy']['order_price']

                        for v, p in list_crypto_of_mexc.items():
                            if v == crypto_close_f:
                                crypto_close_f = p
                                break

                        vol_dollars_sell = getposition_vol(crypto_close_f)

                        print(client_mexc.order(symbol=crypto_close_f, vol=vol_dollars_buy, side=4, type=5))
                    except:
                        pass
                    
                    time.sleep(2)
                    
                    crypto_sell_f = data['ticker']
                    lot_sell_f = abs(data['strategy']['position_size'])
                    levrage_position_sell = int(data['strategy']['leverage'])
                    time_frame = data['strategy']['TimeFrame']
                    order_price_now_sell = data['strategy']['order_price']

                    vol_to_dollars = ((lot_sell_f / order_price_now_sell) * (levrage_position_sell))
                    volume_dollars = change_vol(vol_to_dollars)

                    for e, r in list_crypto_of_mexc.items():
                        if e == crypto_sell_f:
                            crypto_sell_f = r
                            break
                        else:
                            pass
                    
                    #change_leverage
                    print(client_mexc.change_leverage(open_type = 2, leverage = levrage_position_sell, symbol = crypto_sell_f, position_type = 2))
                    
                    time.sleep(1)
                    
                    print(client_mexc.order(symbol=crypto_sell_f, vol=volume_dollars, side=3, type=5))

                    # copy_trade(data=data)

                    text = "open sell future mexc {}, tedad {}, time {}, price {}".format(crypto_sell_f, volume_dollars, time_frame, order_price_now_sell)
                    if chat_id != 0:
                        tb.send_message(chat_id, text)
                        return data
                    else:
                        return data

                except:
                    return {
                            "error": "something its wrong in sell-futures mexc"
                        }

    # Close position sell future
        if data['strategy']['order_action'] == "buy" and data['strategy']['position_size'] >= 0:
            if data['strategy']['message'] == "future_SELL" or data['strategy']['message'] == "future_BUY_SELL":
                if data['strategy']['position_size'] > 0 and data['strategy']['message'] == "future_BUY_SELL":
                    pass
                else:
                    try:
                        time_frame = data['strategy']['TimeFrame']
                        crypto_close_f = data['ticker']
                        order_price_now = data['strategy']['order_price']

                        for v, p in list_crypto_of_mexc.items():
                            if v == crypto_close_f:
                                crypto_close_f = p
                                break

                        vol_dollars_sell = getposition_vol(crypto_close_f)

                        print(client_mexc.order(symbol=crypto_close_f, vol=vol_dollars_buy, side=2, type=5))

                        copy_trade(data=data)

                        text = "close sell future mexc {}, time {}, price {}".format(crypto_close_f, time_frame, order_price_now)
                        if chat_id != 0:
                            tb.send_message(chat_id, text)
                            return data
                        else:
                            return data
                    except:
                        return {
                            "error": "something its wrong in close-sell-futures mexc"
                        }
    # return data




@app.route("/binance", methods=['POST'])
def binance_futures(dmt=None):

    if dmt != None:
        data = dmt
    else:
        data = json.loads(request.data)

    list_crypto_of_binance_future = {"BTCUSDTPERP": "BTCUSDT", "ETHUSDTPERP": "ETHUSDT", "APEUSDTPERP": "APEUSDT",
                                     "SLPUSDTPERP": "SLPUSDT",
                                     "GALAUSDTPERP": "GALAUSDT", "ADAUSDTPERP": "ADAUSDT", "LRCUSDTPERP": "LRCUSDT",
                                     "SOLUSDTPERP": "SOLUSDT",
                                     "SHIBUSDTPERP": "SHIBUSDT", "FTMUSDTPERP": "FTMUSDT", "AVAXUSDTPERP": "AVAXUSDT",
                                     "ICPUSDTPERP": "ICPUSDT",
                                     "TLMUSDTPERP": "TLMUSDT", "CHZUSDTPERP": "CHZUSDT", "MATICUSDTPERP": "MATICUSDT",
                                     "ATOMUSDTPERP": "ATOMUSDT",
                                     "GRTUSDTPERP": "GRTUSDT", "XEMUSDTPERP": "XEMUSDT", "NEARUSDTPERP": "NEARUSDT",
                                     "LINAUSDTPERP": "LINAUSDT",
                                     "LINKUSDTPERP": "LINKUSDT", "BNBUSDTPERP": "BNBUSDT",
                                     "ALGOUSDTPERP": "ALGOUSDT", "DOTUSDTPERP": "DOTUSDT", "DYDXUSDTPERP": "DYDXUSDT",
                                     "SANDUSDTPERP": "SANDUSDT",
                                     "WAVESUSDTPERP": "WAVESUSDT", "DGBUSDTPERP": "DGBUSDT", "RNDRUSDTPERP": "RNDRUSDT",
                                     "ENJUSDTPERP": "ENJUSDT",
                                     "ZECUSDTPERP": "ZECUSDT", "ETCUSDTPERP": "ETCUSDT", "RVNUSDTPERP": "RVNUSDT",
                                     "FLOWUSDTPERP": "FLOWUSDT", "DASHUSDTPERP": "DASHUSDT", "CRVUSDTPERP": "CRVUSDT",
                                     "XRPUSDTPERP": "XRPUSDT", "TELUSDTPERP": "TELUSDT", "1INCHUSDTPERP": "1INCHUSDT",
                                     "DOGEUSDTPERP": "DOGEUSDT",
                                     "BATUSDTPERP": "BATUSDT", "SUSHIUSDTPERP": "SUSHIUSDT", "ONEUSDTPERP": "ONEUSDT",
                                     "OCEANUSDTPERP": "OCEANUSDT",
                                     "THETAUSDTPERP": "THETAUSDT", "FILUSDTPERP": "FILUSDT", "IMXUSDTPERP": "IMXUSDT",
                                     "VETUSDTPERP": "VETUSDT", "TRXUSDTPERP": "TRXUSDT", "MANAUSDTPERP": "MANAUSDT",
                                     "AXSUSDTPERP": "AXSUSDT","FTTUSDTPERP": "FTTUSDT","BTCBUSDPERP": "BTCBUSD",
                                     "ETHBUSDPERP": "ETHBUSD", "APEBUSDPERP": "APEBUSD",
                                     "SLPBUSDPERP": "SLPBUSD",
                                     "GALABUSDPERP": "GALABUSD", "ADABUSDPERP": "ADABUSD", "LRCBUSDPERP": "LRCBUSD",
                                     "SOLBUSDPERP": "SOLBUSD",
                                     "SHIBUSDTPERP": "SHIBUSDT", "FTMBUSDPERP": "FTMBUSD", "AVAXBUSDPERP": "AVAXBUSD",
                                     "ICPBUSDPERP": "ICPBUSD",
                                     "TLMBUSDPERP": "TLMBUSD", "CHZBUSDPERP": "CHZBUSD", "MATICBUSDPERP": "MATICBUSD",
                                     "ATOMBUSDPERP": "ATOMBUSD",
                                     "GRTBUSDPERP": "GRTBUSD", "XEMBUSDPERP": "XEMBUSD", "NEARBUSDPERP": "NEARBUSD",
                                     "LINABUSDPERP": "LINABUSD",
                                     "LINKBUSDPERP": "LINKBUSD", "BNBBUSDPERP": "BNBBUSD",
                                     "ALGOBUSDPERP": "ALGOBUSD", "DOTBUSDPERP": "DOTBUSD", "DYDXBUSDPERP": "DYDXBUSD",
                                     "SANDBUSDPERP": "SANDBUSD",
                                     "WAVESBUSDPERP": "WAVESBUSD", "DGBBUSDPERP": "DGBBUSD", "RNDRBUSDPERP": "RNDRBUSD",
                                     "ENJBUSDPERP": "ENJBUSD",
                                     "ZECBUSDPERP": "ZECBUSD", "ETCBUSDPERP": "ETCBUSD", "RVNBUSDPERP": "RVNBUSD",
                                     "FLOWBUSDPERP": "FLOWBUSD", "DASHBUSDPERP": "DASHBUSD", "CRVBUSDPERP": "CRVBUSD",
                                     "XRPBUSDPERP": "XRPBUSD", "TELBUSDPERP": "TELBUSD", "1INCHBUSDPERP": "1INCHBUSD",
                                     "DOGEBUSDPERP": "DOGEBUSD",
                                     "BATBUSDPERP": "BATBUSD", "SUSHIBUSDPERP": "SUSHIBUSD", "ONEBUSDPERP": "ONEBUSD",
                                     "OCEANBUSDPERP": "OCEANBUSD",
                                     "THETABUSDPERP": "THETABUSD", "FILBUSDPERP": "FILBUSD", "IMXBUSDPERP": "IMXBUSD",
                                     "VETBUSDPERP": "VETBUSD", "TRXBUSDPERP": "TRXBUSD", "MANABUSDPERP": "MANABUSD",
                                     "AXSBUSDPERP": "AXSBUSD","FTTBUSDPERP": "FTTBUSD"}

    def copy_trade(data):
        # fill url_client with URL server your client example like this 'http://example.com', ...
        url_client = []
        if copy_traiding == True:
            if url_client != []:
                data_sending = data
                url_sending = url_client
                for i in url_client:
                    return requests.post(i, data_sending)
            else:
                pass
        else:
            pass

    def change_vol(vol_to_dollar):
        if vol_to_dollar > 1:
            return int(round(vol_to_dollar,0))
        else:
            x = str(vol_to_dollar)
            for i in x:
                if i != '0' and i != '.':
                    c = i
                    break
            l = x.find(c)
            z = l -1
            return round(vol_to_dollar, z)

    if data['passphrase'] != config.PASSPHRASE_Spot:
        if data['passphrase'] != config.PASSPHRASE_future:
            if data['passphrase'] != config.PASSPHRASE_Spot_grid:
                return {
                    "error": "sorry you can't send anything"
                }

    # open position buy future
    if data['passphrase'] == config.PASSPHRASE_future:
        if data['strategy']['order_action'] == "buy" and data['strategy']['position_size'] != 0:
            if data['strategy']['message'] == "future_BUY" or data['strategy']['message'] == "future_BUY_SELL":
                try:
                    time_frame = data['strategy']['TimeFrame']
                    crypto_buy_f = data['ticker']
                    order_price_now_buy = data['strategy']['order_price']
                    lot_buy_f = abs(data['strategy']['position_size'])
                    levrage_position_buy = int(data['strategy']['leverage'])

                    for b, n in list_crypto_of_binance_future.items():
                        if b == crypto_buy_f:
                            crypto_buy_f = n
                            break

                    qty_open = binance.futures_position_information(symbol=crypto_buy_f)

                    for i in qty_open:
                        volla = abs(float(i["positionAmt"]))
                    
                    time.sleep(2)
                    
                    if volla != 0.0:
                        try:
                            print(binance.futures_create_order(symbol=crypto_buy_f, side='BUY', type='MARKET',
                                                           quantity=volla, reduceOnly='true'))
                        except:
                            pass
                    else:
                        pass



                    vol_to_dollars = ((lot_buy_f / order_price_now_buy) * (int(levrage_position_buy)))
                    volume_dollars = change_vol(vol_to_dollars)
                    
                    time.sleep(1)
                    
                    levrage_b = binance.futures_change_leverage(symbol=crypto_buy_f, leverage=levrage_position_buy)
                    print(levrage_b)
                    
                    time.sleep(1)
                    
                    if int(data['strategy']['iso1_cross2']) == 1:
                        try:
                            iso_b = binance.futures_change_margin_type(symbol=crypto_buy_f, marginType='ISOLATED')
                            print(iso_b)
                        except:
                            pass

                    if int(data['strategy']['iso1_cross2']) == 2:
                        try:
                            cross_b = binance.futures_change_margin_type(symbol=crypto_buy_f, marginType='CROSSED')
                            print(cross_b)
                        except:
                            pass
                            
                    time.sleep(1)
                    
                    buy_future = binance.futures_create_order(symbol=crypto_buy_f, side='BUY', type='MARKET',
                                                              quantity=volume_dollars)
                    print(buy_future)

                    copy_trade(data=data)

                    text = "open buy future binance {}, tedad {}, time {}, price {}".format(crypto_buy_f, lot_buy_f, time_frame, order_price_now_buy)
                    if chat_id != 0:
                        tb.send_message(chat_id, text)
                        return data
                    else:
                        return data
                except:
                    return {
                            "error": "something its wrong in buy-futures binance"
                        }

    # Close position buy future
        if data['strategy']['order_action'] == "sell" and data['strategy']['position_size'] <= 0:
            if data['strategy']['message'] == "future_BUY" or data['strategy']['message'] == "future_BUY_SELL":
                if data['strategy']['position_size'] < 0 and data['strategy']['message'] == "future_BUY_SELL":
                    pass
                else:
                    try:
                        crypto_close_f = data['ticker']
                        time_frame = data['strategy']['TimeFrame']
                        order_price_now = data['strategy']['order_price']

                        for b, n in list_crypto_of_binance_future.items():
                            if b == crypto_close_f:
                                crypto_close_f = n
                                break

                        qty_open = binance.futures_position_information(symbol=crypto_close_f)

                        for i in qty_open:
                            volla = abs(float(i["positionAmt"]))

                        print(binance.futures_create_order(symbol=crypto_close_f, side='SELL', type='MARKET',
                                                       quantity=volla, reduceOnly='true'))

                        copy_trade(data=data)

                        text = "close buy future binance {}, time {}, price{}".format(crypto_close_f, time_frame, order_price_now)
                        if chat_id != 0:
                            tb.send_message(chat_id, text)
                            return data
                        else:
                            return data
                    except:
                        return {
                                "error": "something its wrong in close-buy-futures binance"
                            }

    # Open position sell future
        if data['strategy']['order_action'] == "sell" and data['strategy']['position_size'] != 0:
            if data['strategy']['message'] == "future_SELL" or data['strategy']['message'] == "future_BUY_SELL":
                try:
                    time_frame = data['strategy']['TimeFrame']
                    crypto_sell_f = data['ticker']
                    order_price_now_sell = data['strategy']['order_price']
                    lot_sell_f = abs(data['strategy']['position_size'])
                    levrage_position_sell = int(data['strategy']['leverage'])

                    for b, n in list_crypto_of_binance_future.items():
                        if b == crypto_sell_f:
                            crypto_sell_f = n
                            break

                    qty_open = binance.futures_position_information(symbol=crypto_sell_f)

                    for i in qty_open:
                        volla = abs(float(i["positionAmt"]))
                    
                    time.sleep(2)
                    
                    if volla != 0.0:
                        try:
                            print(binance.futures_create_order(symbol=crypto_sell_f, side='SELL', type='MARKET',
                                                           quantity=volla, reduceOnly='true'))
                        except:
                            pass
                    else:
                        pass


                    vol_to_dollars = ((lot_sell_f / order_price_now_sell) * (int(levrage_position_sell)))
                    volume_dollars = change_vol(vol_to_dollars)

                    time.sleep(1)

                    levrage_b = binance.futures_change_leverage(symbol=crypto_sell_f, leverage=levrage_position_sell)
                    print(levrage_b)

                    time.sleep(1)
                    
                    if int(data['strategy']['iso1_cross2']) == 1:
                        try:
                            iso_b = binance.futures_change_margin_type(symbol=crypto_sell_f, marginType='ISOLATED')
                            print(iso_b)
                        except:
                            pass

                    if int(data['strategy']['iso1_cross2']) == 2:
                        try:
                            cross_b = binance.futures_change_margin_type(symbol=crypto_sell_f, marginType='CROSSED')
                            print(cross_b)
                        except:
                            pass
                    
                    time.sleep(1)
                    
                    buy_future = binance.futures_create_order(symbol=crypto_sell_f, side='SELL', type='MARKET',
                                                              quantity=volume_dollars)
                    print(buy_future)

                    copy_trade(data=data)

                    text = "open sell future binance {}, tedad {}, time {}, price {}".format(crypto_sell_f, lot_sell_f, time_frame, order_price_now_sell)
                    if chat_id != 0:
                        tb.send_message(chat_id, text)
                        return data
                    else:
                        return data
                except:
                    return {
                            "error": "something its wrong in sell-futures binance"
                        }

    # Close position sell future
        if data['strategy']['order_action'] == "buy" and data['strategy']['position_size'] >= 0:
            if data['strategy']['message'] == "future_SELL" or data['strategy']['message'] == "future_BUY_SELL":
                if data['strategy']['position_size'] > 0 and data['strategy']['message'] == "future_BUY_SELL":
                    pass
                else:
                    try:
                        crypto_close_f = data['ticker']
                        time_frame = data['strategy']['TimeFrame']
                        order_price_now = data['strategy']['order_price']

                        for v, p in list_crypto_of_binance_future.items():
                            if v == crypto_close_f:
                                crypto_close_f = p
                                break


                        qty_open = binance.futures_position_information(symbol=crypto_close_f)

                        for i in qty_open:
                            volla = abs(float(i["positionAmt"]))

                        print(binance.futures_create_order(symbol=crypto_close_f, side='BUY', type='MARKET',
                                                      quantity=volla, reduceOnly='true'))

                        copy_trade(data=data)

                        text = "close sell future binance {}, time {}, price {}".format(crypto_close_f, time_frame, order_price_now)
                        if chat_id != 0:
                            tb.send_message(chat_id, text)
                            return data
                        else:
                            return data
                    except:
                        return {
                            "error": "something its wrong in close-sell-futures binance"
                        }
    # return data



@app.route('/coinex', methods=['POST'])
def webhook(dmt=None):

    if dmt != None:
        data = dmt
    else:
        data = json.loads(request.data)

    all_crypto_coinex = {"BTCUSDT": "BTC", "ETHUSDT": "ETH", "KDAUSDT": "KDA", "LUNAUSDT": "LUNA",
                         "VRAUSDT": "VRA", "ADAUSDT": "ADA", "BLOKUSDT": "BLOK", "SOLUSDT": "SOL",
                         "SHIBUSDT": "SHIB", "FTMUSDT": "FTM", "AVAXUSDT": "AVAX", "HTRUSDT": "HTR",
                         "STRONGUSDT": "STRONG", "QRDOUSDT": "QRDO", "MATICUSDT": "MATIC", "ATOMUSDT": "ATOM",
                         "GALAUSDT": "GALA", "HEROUSDT": "HERO", "NEARUSDT": "NEAR", "KCSUSDT": "KCS",
                         "LINKUSDT": "LINK", "BNBUSDT": "BNB",
                         "CROUSDT": "CRO", "DOTUSDT": "DOT", "BOSONUSDT": "BOSON", "SANDUSDT": "SAND",
                         "WAVESUSDT": "WAVES", "ROSEUSDT": "ROSE", "RNDRUSDT": "RNDR", "SDAOUSDT": "SDAO",
                         "ZECUSDT": "ZEC", "ETCUSDT": "ETC", "ANCUSDT": "ANC", "RUNEUSDT": "RUNE",
                         "APEUSDT": "APE",
                         "MOVRUSDT": "MOVR",
                         "XRPUSDT": "XRP", "TELUSDT": "TEL", "JASMYUSDT": "JASMY", "DOGEUSDT": "DOGE",
                         "PYRUSDT": "PYR", "MANAUSDT": "MANA", "ONEUSDT": "ONE", "ALGOUSDT": "ALGO",
                         "ELONUSDT": "ELON", "FLUXUSDT": "FLUX", "IMXUSDT": "IMX", "VETUSDT": "VET",
                         "RMRKUSDT": "RMRK", "QNTUSDT": "QNT"}
    def copy_trade(data):
        # fill url_client with URL server your client example like this 'http://example.com', ...
        url_client = []
        if copy_traiding == True:
            if url_client != []:
                data_sending = data
                url_sending = url_client
                for i in url_client:
                    return requests.post(i, data_sending)
            else:
                pass
        else:
            pass

    def balance(name, list_crypto):
        b = ''
        bln = coinex.balance_info()
        for z, y in list_crypto.items():
            if z == name:
                b = y
        for i in bln:
            if i == b:
                bln_net = bln[b]['available']
        return float(bln_net)

    def change_vol(vol_to_dollar):
        if vol_to_dollar > 1:
            return int(round(vol_to_dollar,0))
        else:
            x = str(vol_to_dollar)
            for i in x:
                if i != '0' and i != '.':
                    c = i
                    break
            l = x.find(c)
            z = l -1
            return round(vol_to_dollar, z)

    if data['passphrase'] != config.PASSPHRASE_Spot:
        if data['passphrase'] != config.PASSPHRASE_future:
            if data['passphrase'] != config.PASSPHRASE_Spot_grid:
                return {
                    "error": "sorry you can't send anything"
                }
    if data['passphrase'] == config.PASSPHRASE_Spot_grid:
        if data['strategy']['order_action'] == "buy":
            try:
                crypto_buy_grid = data['ticker']
                buy_spot_grid = data['strategy']['order_action']
                net_price_grid_buy = data['strategy']['order_price']
                lot_buy_grid = float(data['strategy']['order_contracts'])
                time_frame_grid_buy = data['strategy']['TimeFrame']

                buy_Spot = coinex.order_market(crypto_buy_grid, buy_spot_grid, lot_buy_grid)
                print(buy_Spot)

                lot_buy_zx = float(buy_Spot.get('deal_amount'))

                buy_in_db_grid = Spots(position_lot=lot_buy_zx, name_curency=crypto_buy_grid, timeframe=time_frame_grid_buy,
                                       net_price=net_price_grid_buy, net_dollar=lot_buy_grid)
                db.session.add(buy_in_db_grid)
                db.session.commit()

                copy_trade(data=data)

                text = "coinex kharid {}, tedad {}, price {} spot-grid".format(crypto_buy_grid, lot_buy_grid, net_price_grid_buy)
                if chat_id != 0:
                    tb.send_message(chat_id, text)
                    return data
                else:
                    return data
            except:
                return {
                    "error": "something its wrong in buy-grid coinex"
                }

        if data['strategy']['order_action'] == "sell":
            try:
                crypto_sell_grid = data['ticker']
                sell_spot = data['strategy']['order_action']
                net_price_grid_sell = data['strategy']['order_price']
                time_frame_grid_sell = data['strategy']['TimeFrame']

                quary_time_grid = db.session.query(Spots).filter(Spots.name_curency == crypto_sell_grid,
                                                                 Spots.timeframe == time_frame_grid_sell,
                                                                 Spots.net_price < net_price_grid_sell).all()
                if quary_time_grid != []:
                    if dca_traiding == True:
                        allins = []
                        for g in quary_time_grid:
                            all_ins = g.net_dollar
                            allins.append(all_ins)
                        all_lots = sum(allins)
                        dollar_lots = all_lots / net_price_grid_sell
                        sell_Spot = coinex.order_market(crypto_sell_grid, sell_spot, dollar_lots)
                        print(sell_Spot)
                        for n in quary_time_grid:
                            db.session.delete(n)
                            db.session.commit()

                        copy_trade(data=data)

                        text = "coinex forosh {}, tedad {}, price {} spot-grid-dca".format(crypto_sell_grid, all_lots,
                                                                                net_price_grid_sell)
                        if chat_id != 0:
                            tb.send_message(chat_id, text)
                            return data
                        else:
                            return data

                    else:
                        allin = []
                        for j in quary_time_grid:
                            all_in = float(j.position_lot)
                            allin.append(all_in)
                        all_lots = sum(allin)
                        try:
                            sell_Spot = coinex.order_market(crypto_sell_grid, sell_spot, all_lots)
                            print(sell_Spot)
                            for d in quary_time_grid:
                                db.session.delete(d)
                                db.session.commit()

                            copy_trade(data=data)

                            text = "coinex forosh {}, tedad {}, price {} spot-grid".format(crypto_sell_grid, all_lots,
                                                                                    net_price_grid_sell)
                            if chat_id != 0:
                                tb.send_message(chat_id, text)
                                return data
                            else:
                                return data
                        except:
                            total_bln = balance(crypto_sell_grid, all_crypto_coinex)
                            if total_bln < all_lots:
                                sell_Spot = coinex.order_market(crypto_sell_grid, sell_spot, total_bln)
                                print(sell_Spot)
                                for d in quary_time_grid:
                                    db.session.delete(d)
                                    db.session.commit()

                                copy_trade(data=data)

                                text = "coinex forosh {}, tedad {}, price {} spot-grid".format(crypto_sell_grid, all_lots,
                                                                                        net_price_grid_sell)
                                if chat_id != 0:
                                    tb.send_message(chat_id, text)
                                    return data
                                else:
                                    return data
            except:
                return {
                    "error": "something its wrong in sell-grid coinex"
                }


    if data['passphrase'] == config.PASSPHRASE_Spot:
        if data['strategy']['order_action'] == "buy":
            try:
                crypto_buy = data['ticker']
                buy_spot = data['strategy']['order_action']
                net_price_spot = data['strategy']['order_price']
                lot_buy = float(data['strategy']['order_contracts'])
                time_frame_spot = data['strategy']['TimeFrame']

                quary_empty_order = db.session.query(Dca).filter(Dca.name_curency == crypto_buy,
                                                                Dca.timeframe == time_frame_spot).all()
                for p in quary_empty_order:
                    db.session.delete(p)
                    db.session.commit()

                buy_Spott = coinex.order_market(crypto_buy, buy_spot, lot_buy)
                print(buy_Spott)

                lot_buy_zxsv = float(buy_Spott.get('deal_amount'))

                buy_in_db_spot = Dca(position_lot=lot_buy_zxsv, name_curency=crypto_buy, timeframe=time_frame_spot,
                                     net_price=net_price_spot, net_dollar=lot_buy)
                db.session.add(buy_in_db_spot)
                db.session.commit()

                copy_trade(data=data)

                text = "coinex kharid {}, tedad {}, price {} spot".format(crypto_buy, lot_buy_zxsv, net_price_spot)
                if chat_id != 0:
                    tb.send_message(chat_id, text)
                    return data
                else:
                    return data
            except:
                return {
                    "error": "something its wrong in buy-spot coinex"
                }

        if data['strategy']['order_action'] == "sell":
            try:
                crypto_sell = data['ticker']
                sell_spot = data['strategy']['order_action']
                net_price_sell = data['strategy']['order_price']
                lot_sells = float(data['strategy']['order_contracts'])
                lot_sell = round((lot_sells / net_price_sell), 8)
                time_frame_spot_sell = data['strategy']['TimeFrame']

                quary_time_spott = db.session.query(Dca).filter(Dca.name_curency == crypto_sell,
                                                                Dca.timeframe == time_frame_spot_sell).all()

                if dca_traiding == True:
                    quary_time_spot = db.session.query(Dca).filter(Dca.name_curency == crypto_sell,
                                                                   Dca.timeframe == time_frame_spot_sell,
                                                                   Dca.net_price < net_price_sell).all()
                    if quary_time_spot == []:
                        dollar_valuezz = quary_time_spott[0].position_lot
                        dollar_value_total = float(dollar_valuezz)
                        try:
                            sell_Spot = coinex.order_market(crypto_sell, sell_spot, dollar_value_total)
                            print(sell_Spot)
                            for p in quary_time_spot:
                                db.session.delete(p)
                                db.session.commit()

                            copy_trade(data=data)

                            text = "coinex forosh {}, tedad {}, price {} spot-dca".format(crypto_sell, lot_sell, net_price_sell)
                            if chat_id != 0:
                                tb.send_message(chat_id, text)
                                return data
                            else:
                                return data
                        except:
                            total_bln = balance(crypto_sell,all_crypto_coinex)
                            if total_bln < dollar_value_total:
                                sell_Spot = coinex.order_market(crypto_sell, sell_spot, total_bln)
                                print(sell_Spot)
                                for p in quary_time_spot:
                                    db.session.delete(p)
                                    db.session.commit()

                                copy_trade(data=data)

                                text = "coinex forosh {}, tedad {}, price {} spot-dca".format(crypto_sell, lot_sell, net_price_sell)
                                if chat_id != 0:
                                    tb.send_message(chat_id, text)
                                    return data
                                else:
                                    return data
                    else:
                        sell_Spot = coinex.order_market(crypto_sell, sell_spot, lot_sell)
                        print(sell_Spot)

                        copy_trade(data=data)

                        text = "coinex forosh {}, tedad {}, price {} spot-dca".format(crypto_sell, lot_sell, net_price_sell)
                        if chat_id != 0:
                            tb.send_message(chat_id, text)
                            return data
                        else:
                            return data
                else:
                    dollar_valuezz = quary_time_spott[0].position_lot
                    dollar_value_total = float(dollar_valuezz)
                    try:
                        sell_Spot = coinex.order_market(crypto_sell, sell_spot, dollar_value_total)
                        print(sell_Spot)
                        for p in quary_time_spott:
                            db.session.delete(p)
                            db.session.commit()
                        copy_trade(data=data)
                        text = "coinex forosh {}, tedad {}, price {} spot".format(crypto_sell, lot_sell, net_price_sell)
                        if chat_id != 0:
                            tb.send_message(chat_id, text)
                            return data
                        else:
                            return data
                    except:
                        total_bln = balance(crypto_sell, all_crypto_coinex)
                        if total_bln < dollar_value_total:
                            sell_Spot = coinex.order_market(crypto_sell, sell_spot, total_bln)
                            print(sell_Spot)
                            for p in quary_time_spott:
                                db.session.delete(p)
                                db.session.commit()
                            copy_trade(data=data)
                            text = "coinex forosh {}, tedad {}, price {} spot".format(crypto_sell, lot_sell, net_price_sell)
                            if chat_id != 0:
                                tb.send_message(chat_id, text)
                                return data
                            else:
                                return data
            except:
                return {
                    "error": "something its wrong in sell-spot coinex"
                }

    # FUTURES

    # Open position buy future
    if data['passphrase'] == config.PASSPHRASE_future:
        if data['strategy']['order_action'] == "buy" and data['strategy']['position_size'] != 0:
            if data['strategy']['message'] == "future_BUY" or data['strategy']['message'] == "future_BUY_SELL":
                try:
                    crypto_buy_f = data['ticker']
                    lot_buy_f = abs(data['strategy']['position_size'])
                    order_price_now = data['strategy']['order_price']
                    iso_crosss_buy = int(data['strategy']['iso1_cross2'])
                    levrage_position_buy = data['strategy']['leverage']
                    time_frame = data['strategy']['TimeFrame']

                    vol_to_dollar = ((lot_buy_f / order_price_now) * (int(levrage_position_buy)))
                    volume_dollar = change_vol(vol_to_dollar)

                    try:
                        pos_id_en = api.query_position_pending(market=crypto_buy_f)
                        pos_id_ens = pos_id_en['data']
                        pos_id_enss = pos_id_ens[0]
                        pos_id_ensse = pos_id_enss.get("position_id")
                        print(api.close_market(crypto_buy_f, pos_id_ensse))
                        # copy_trade(data=data)
                    except:
                        pass
                    
                    time.sleep(2)

                    print(api.adjust_leverage(crypto_buy_f, iso_crosss_buy, levrage_position_buy))

                    time.sleep(1)
                    # Side, 1: Sell, 2: Buy
                    buy_future = api.put_market_order(crypto_buy_f, 2, volume_dollar)
                    print(buy_future)

                    copy_trade(data=data)

                    text = "coinex buy-future {}, tedad {}, time {}, price {}".format(crypto_buy_f, volume_dollar, time_frame,order_price_now)
                    if chat_id != 0:
                        tb.send_message(chat_id, text)
                        return data
                    else:
                        return data
                except:
                    return {
                        "error": "something its wrong in buy-futures coinex"
                    }

    # Close position buy future
        if data['strategy']['order_action'] == "sell" and data['strategy']['position_size'] <= 0:
            if data['strategy']['message'] == "future_BUY" or data['strategy']['message'] == "future_BUY_SELL":
                if data['strategy']['position_size'] < 0 and data['strategy']['message'] == "future_BUY_SELL":
                    pass
                else:
                    time_frame = data['strategy']['TimeFrame']
                    crypto_close_f = data['ticker']
                    order_price_now_buy_close = data['strategy']['order_price']
                    try:
                        pos_id_en = api.query_position_pending(market=crypto_close_f)
                        pos_id_ens = pos_id_en['data']
                        pos_id_enss = pos_id_ens[0]
                        pos_id_ensse = pos_id_enss.get("position_id")
                        print(api.close_market(crypto_close_f, pos_id_ensse))
                        copy_trade(data=data)
                        text = "coinex close-buy-future {}, time {}, price {}".format(crypto_close_f, time_frame, order_price_now_buy_close)
                        if chat_id != 0:
                            tb.send_message(chat_id, text)
                            return data
                        else:
                            return data
                    except:
                        return {
                            "error": "something its wrong in close_buy-futures coinex"
                        }

    # Open position sell future
        if data['strategy']['order_action'] == "sell" and data['strategy']['position_size'] != 0:
            if data['strategy']['message'] == "future_SELL" or data['strategy']['message'] == "future_BUY_SELL":
                try:
                    crypto_sell_f = data['ticker']
                    lot_sell_f = abs(data['strategy']['position_size'])
                    order_price_now_sell = data['strategy']['order_price']
                    iso_crosss_sell = int(data['strategy']['iso1_cross2'])
                    levrage_position_sell = data['strategy']['leverage']
                    time_frame = data['strategy']['TimeFrame']

                    vol_to_dollars = ((lot_sell_f / order_price_now_sell) * (int(levrage_position_sell)))
                    volume_dollars = change_vol(vol_to_dollars)

                    try:
                        pos_id_en = api.query_position_pending(market=crypto_sell_f)
                        pos_id_ens = pos_id_en['data']
                        pos_id_enss = pos_id_ens[0]
                        pos_id_ensse = pos_id_enss.get("position_id")
                        print(api.close_market(crypto_sell_f, pos_id_ensse))
                        # copy_trade(data=data)
                    except:
                        pass
                    
                    time.sleep(2)
                    
                    print(api.adjust_leverage(crypto_sell_f, iso_crosss_sell, levrage_position_sell))
                    
                    time.sleep(1)
                    # Side, 1: Sell, 2: Buy
                    sell_future = api.put_market_order(crypto_sell_f, 1, volume_dollars)
                    print(sell_future)

                    copy_trade(data=data)

                    text = "coinex sell-future {}, tedad {}, time {}, price {}".format(crypto_sell_f, volume_dollars, time_frame,order_price_now_sell)
                    if chat_id != 0:
                        tb.send_message(chat_id, text)
                        return data
                    else:
                        return data
                except:
                    return {
                        "error": "something its wrong in sell-futures coinex"
                    }

    # Close position sell future
        if data['strategy']['order_action'] == "buy" and data['strategy']['position_size'] >= 0:
            if data['strategy']['message'] == "future_SELL" or data['strategy']['message'] == "future_BUY_SELL":
                if data['strategy']['position_size'] > 0 and data['strategy']['message'] == "future_BUY_SELL":
                    pass
                else:
                    time_frame = data['strategy']['TimeFrame']
                    crypto_close_f = data['ticker']
                    order_price_now_sell_close = data['strategy']['order_price']
                    try:
                        pos_id_end = api.query_position_pending(market=crypto_close_f)
                        pos_id_ensd = pos_id_end['data']
                        pos_id_enssd = pos_id_ensd[0]
                        pos_id_enssed = pos_id_enssd.get("position_id")
                        print(api.close_market(crypto_close_f, pos_id_enssed))
                        copy_trade(data=data)
                        text = "coinex close-sell-future {}, time {}, price {}".format(crypto_close_f, time_frame, order_price_now_sell_close)
                        if chat_id != 0:
                            tb.send_message(chat_id, text)
                            return data
                        else:
                            return data
                    except:
                        return {
                            "error": "something its wrong in close_sell-futures coinex"
                        }

    # return data



@app.route("/bingx", methods=['POST'])
def bingx(dmt=None):

    if dmt != None:
        data = dmt
    else:
        data = json.loads(request.data)


    list_crypto_of_bingx = {"BTCUSDT.PS": "BTC-USDT", "ETHUSDT.PS": "ETH-USDT", "LTCUSDT.PS": "LTC-USDT",
                             "LUNAUSDT.PS": "LUNA-USDT", "CFXUSDT.PS": "CFX-USDT",
                             "VRAUSDT.PS": "VRA-USDT", "LDOUSDT.PS": "LDO-USDT", "API3USDT.PS": "API3-USDT",
                             "SKLUSDT.PS": "SKL-USDT", "KLAUSDT.PS": "KLA-USDT", "ADAUSDT.PS": "ADA-USDT",
                             "SNXUSDT.PS": "SNX-USDT", "CELUSDT.PS": "CEL-USDT", "RVNUSDT.PS": "RVNA-USDT",
                             "BONKUSDT.PS": "BONK-USDT", "FLOWUSDT.PS": "FLOW-USDT", "RUNEUSDT.PS": "RUNE-USDT",
                             "DASHUSDT.PS": "DASH-USDT", "ANKRUSDT.PS": "ANKR-USDT", "XLMUSDT.PS": "XLM-USDT",
                             "SOLUSDT.PS": "SOL-USDT","COTIUSDT.PS": "COTI-USDT",
                             "SHIBUSDT.PS": "SHIB-USDT", "FTMUSDT.PS": "FTM-USDT", "AVAXUSDT.PS": "AVAX-USDT",
                             "HTRUSDT.PS": "HTR-USDT",
                             "STRONGUSDT.PS": "STRONG-USDT", "PEOPLEUSDT.PS": "PEOPLE-USDT", "MATICUSDT.PS": "MATIC-USDT",
                             "ALICEGUSDT.PS": "ALICE-USDT", "ARUSDT.PS": "AR-USDT", "XTZUSDT.PS": "XTZ-USDT",
                             "ATOMUSDT.PS": "ATOM-USDT",
                             "SUSHIUSDT.PS": "SUSHI-USDT", "KSMEUSDT.PS": "KSM-USDT", "ONTUSDT.PS": "ONT-USDT",
                             "ENSUSDT.PS": "ENS-USDT", "CRVUSDT.PS": "CRV-USDT", "KAVAUSDT.PS": "KAVA-USDT",
                             "ONTUSDT.PS": "ONT-USDT", "IOSTUSDT.PS": "IOST-USDT", "LRCUSDT.PS": "LRC-USDT",
                             "NERUSDT.PS": "NER-USDT", "FILUSDT.PS": "FIL-USDT", "BATUSDT.PS": "BAT-USDT",
                             "DYDXUSDT.PS": "DYDX-USDT", "EOSUSDT.PS": "EOS-USDT", "TRXUSDT.PS": "TRX-USDT",
                             "ZRXUSDT.PS": "ZRX-USDT", "OMGUSDT.PS": "OMG-USDT", "STORJUSDT.PS": "STORJ-USDT",
                             "GMTUSDT.PS": "GMT-USDT", "GALUSDT.PS": "GAL-USDT", "ROSEUSDT.PS": "ROSE-USDT",
                             "1INCHUSDT.PS": "1INCH-USDT", "IOTXUSDT.PS": "IOTX-USDT", "BCHUSDT.PS": "BCH-USDT",
                             "CHZUSDT.PS": "CHZ-USDT", "HBARUSDT.PS": "HBAR-USDT", "YFIUSDT.PS": "YFI-USDT",
                             "KNCUSDT.PS": "KNC-USDT", "CELUSDT.PS": "CEL-USDT", "THETAUSDT.PS": "THETA-USDT",
                             "ENJUSDT.PS": "ENJ-USDT", "ZILUSDT.PS": "ZIL-USDT", "FLMUSDT.PS": "FLM-USDT",
                             "AAVEUSDT.PS": "AAVE-USDT", "GRTUSDT.PS": "GRT-USDT", "APTUSDT.PS": "APT-USDT",
                             "GALAUSDT.PS": "GALA-USDT", "MASKUSDT.PS": "MASK-USDT", "NEARUSDT.PS": "NEAR-USDT",
                             "KCSUSDT.PS": "KCS-USDT",
                             "LINKUSDT.PS": "LINK-USDT", "BNBUSDT.PS": "BNB-USDT",
                             "CROUSDT.PS": "CRO-USDT", "DOTUSDT.PS": "DOT-USDT", "BOSONUSDT.PS": "BOSON-USDT",
                             "SANDUSDT.PS": "SAND-USDT",
                             "WAVESUSDT.PS": "WAVES-USDT", "ROSEUSDT.PS": "ROSE-USDT", "RNDRUSDT.PS": "RNDR-USDT",
                             "SDAOUSDT.PS": "SDAO-USDT",
                             "ZECUSDT.PS": "ZEC-USDT", "ETCUSDT.PS": "ETC-USDT", "ANCUSDT.PS": "ANC-USDT",
                             "RUNEUSDT.PS": "RUNE-USDT", "APEUSDT.PS": "APE-USDT",
                             "MOVRUSDT.PS": "MOVR-USDT",
                             "XRPUSDT.PS": "XRP-USDT", "TELUSDT.PS": "TEL-USDT", "JASMYUSDT.PS": "JASMY-USDT",
                             "DOGEUSDT.PS": "DOGE-USDT",
                             "PYRUSDT.PS": "PYR-USDT", "MANAUSDT.PS": "MANA-USDT", "ONEUSDT.PS": "ONE-USDT",
                             "CELRUSDT.PS": "CELR-USDT", "ANTUSDT.PS": "ANT-USDT", "C98USDT.PS": "C98-USDT",
                             "ALGOUSDT.PS": "ALGO-USDT",
                             "ELONUSDT.PS": "ELON-USDT", "FLUXUSDT.PS": "FLUX-USDT", "IMXUSDT.PS": "IMX-USDT",
                             "VETUSDT.PS": "VET-USDT",
                             "RMRKUSDT.PS": "RMRK-USDT", "OPUSDT.PS": "OP-USDT"}


    def copy_trade(data):
        # fill url_client with URL server your client example like this 'http://example.com', ...
        url_client = []
        if copy_traiding == True:
            if url_client != []:
                data_sending = data
                url_sending = url_client
                for i in url_client:
                    return requests.post(i, data_sending)
            else:
                pass
        else:
            pass

    def getposition_vol(symbol):
        a = getPositions(symbol)
        x = json.loads(a.decode('utf-8'))
        y = x['data']['positions']
        z = y[0]
        w = z['availableVolume']
        return w

    def change_vol(vol_to_dollar):
        if vol_to_dollar > 1:
            return int(round(vol_to_dollar,0))
        else:
            x = str(vol_to_dollar)
            for i in x:
                if i != '0' and i != '.':
                    c = i
                    break
            l = x.find(c)
            z = l -1
            return round(vol_to_dollar, z)

    if data['passphrase'] != config.PASSPHRASE_Spot:
        if data['passphrase'] != config.PASSPHRASE_future:
            if data['passphrase'] != config.PASSPHRASE_Spot_grid:
                return {
                    "error": "sorry you can't send anything"
                }

    # open position buy future
    if data['passphrase'] == config.PASSPHRASE_future:
        if data['strategy']['order_action'] == "buy" and data['strategy']['position_size'] != 0:
            if data['strategy']['message'] == "future_BUY" or data['strategy']['message'] == "future_BUY_SELL":
                try:
                    try:
                        time_frame = data['strategy']['TimeFrame']
                        crypto_close_f = data['ticker']
                        order_price_now = data['strategy']['order_price']

                        for b, n in list_crypto_of_bingx.items():
                            if b == crypto_close_f:
                                crypto_close_f = n
                                break

                        vol_dollars_buy = getposition_vol(crypto_close_f)

                        print(placeOrder(crypto_close_f, "Bid", 0, vol_dollars_buy, "Market", "Close"))
                    except:
                        pass
                        
                    time.sleep(2)

                    crypto_buy_f = data['ticker']
                    lot_buy_f = abs(data['strategy']['position_size'])
                    levrage_position_buy = int(data['strategy']['leverage'])
                    time_frame = data['strategy']['TimeFrame']
                    order_price_now_buy = data['strategy']['order_price']

                    vol_to_dollars = ((lot_buy_f / order_price_now_buy) * (levrage_position_buy))
                    volume_dollars = change_vol(vol_to_dollars)

                    for z, y in list_crypto_of_bingx.items():
                        if z == crypto_buy_f:
                            crypto_buy_f = y
                            break
                        else:
                            pass

                    # if int(data['strategy']['iso1_cross2']) == 1:
                        # margin_mode(crypto_buy_f,"Isolated")
                    # else:
                        # margin_mode(crypto_buy_f,"Cross")

                    print(leverage_change(crypto_buy_f, "Long", levrage_position_buy))
                    
                    time.sleep(1)
                    
                    print(placeOrder(crypto_buy_f, "Bid", 0, volume_dollars, "Market", "Open"))

                    text = "open buy future bingx {}, tedad {}, time {}, price {}".format(crypto_buy_f, volume_dollars, time_frame, order_price_now_buy)
                    if chat_id != 0:
                        tb.send_message(chat_id, text)
                        return data
                    else:
                        return data
                except:
                    return {
                            "error": "something its wrong in buy-futures bingx"
                        }

    # Close position buy future
        if data['strategy']['order_action'] == "sell" and data['strategy']['position_size'] <= 0:
            if data['strategy']['message'] == "future_BUY" or data['strategy']['message'] == "future_BUY_SELL":
                if data['strategy']['position_size'] < 0 and data['strategy']['message'] == "future_BUY_SELL":
                    pass
                else:
                    try:
                        time_frame = data['strategy']['TimeFrame']
                        crypto_close_f = data['ticker']
                        order_price_now = data['strategy']['order_price']

                        for b, n in list_crypto_of_bingx.items():
                            if b == crypto_close_f:
                                crypto_close_f = n
                                break

                        vol_dollars_buy = getposition_vol(crypto_close_f)

                        print(placeOrder(crypto_close_f, "Ask", 0, vol_dollars_buy, "Market", "Close"))

                        copy_trade(data=data)

                        text = "close buy future bingx {}, time {}, price{}".format(crypto_close_f, time_frame, order_price_now)
                        if chat_id != 0:
                            tb.send_message(chat_id, text)
                            return data
                        else:
                            return data
                    except:
                        return {
                                "error": "something its wrong in close-buy-futures bingx"
                            }

    # Open position sell future
        if data['strategy']['order_action'] == "sell" and data['strategy']['position_size'] != 0:
            if data['strategy']['message'] == "future_SELL" or data['strategy']['message'] == "future_BUY_SELL":
                try:
                    try:
                        time_frame = data['strategy']['TimeFrame']
                        crypto_close_f = data['ticker']
                        order_price_now = data['strategy']['order_price']

                        for v, p in list_crypto_of_bingx.items():
                            if v == crypto_close_f:
                                crypto_close_f = p
                                break

                        vol_dollars_sell = getposition_vol(crypto_close_f)

                        print(placeOrder(crypto_close_f, "Ask", 0, vol_dollars_sell, "Market", "Close"))
                    except:
                        pass
                    
                    time.sleep(2)
                    
                    crypto_sell_f = data['ticker']
                    lot_sell_f = abs(data['strategy']['position_size'])
                    levrage_position_sell = int(data['strategy']['leverage'])
                    time_frame = data['strategy']['TimeFrame']
                    order_price_now_sell = data['strategy']['order_price']

                    vol_to_dollars = ((lot_sell_f / order_price_now_sell) * (levrage_position_sell))
                    volume_dollars = change_vol(vol_to_dollars)

                    for e, r in list_crypto_of_bingx.items():
                        if e == crypto_sell_f:
                            crypto_sell_f = r
                            break
                        else:
                            pass

                    # if int(data['strategy']['iso1_cross2']) == 1:
                        # margin_mode(crypto_sell_f,"Isolated")
                    # else:
                        # margin_mode(crypto_sell_f,"Cross")

                    print(leverage_change(crypto_sell_f, "Short", levrage_position_sell))
                    
                    time.sleep(1)
                    
                    print(placeOrder(crypto_sell_f, "Ask", 0, volume_dollars, "Market", "Open"))

                    copy_trade(data=data)

                    text = "open sell future bingx {}, tedad {}, time {}, price {}".format(crypto_sell_f, volume_dollars, time_frame, order_price_now_sell)
                    if chat_id != 0:
                        tb.send_message(chat_id, text)
                        return data
                    else:
                        return data

                except:
                    return {
                            "error": "something its wrong in sell-futures bingx"
                        }

    # Close position sell future
        if data['strategy']['order_action'] == "buy" and data['strategy']['position_size'] >= 0:
            if data['strategy']['message'] == "future_SELL" or data['strategy']['message'] == "future_BUY_SELL":
                if data['strategy']['position_size'] > 0 and data['strategy']['message'] == "future_BUY_SELL":
                    pass
                else:
                    try:
                        time_frame = data['strategy']['TimeFrame']
                        crypto_close_f = data['ticker']
                        order_price_now = data['strategy']['order_price']

                        for v, p in list_crypto_of_bingx.items():
                            if v == crypto_close_f:
                                crypto_close_f = p
                                break

                        vol_dollars_sell = getposition_vol(crypto_close_f)

                        print(placeOrder(crypto_close_f, "Bid", 0, vol_dollars_sell, "Market", "Close"))

                        copy_trade(data=data)

                        text = "close sell future bingx {}, time {}, price {}".format(crypto_close_f, time_frame, order_price_now)
                        if chat_id != 0:
                            tb.send_message(chat_id, text)
                            return data
                        else:
                            return data
                    except:
                        return {
                            "error": "something its wrong in close-sell-futures bingx"
                        }
    # return data



@app.route("/kucoin", methods=['POST'])
def hello(dmt=None):

    if dmt != None:
        data = dmt
    else:
        data = json.loads(request.data)


    list_crypto_of_kucoin = {"BTCUSDT": "BTC-USDT", "ETHUSDT": "ETH-USDT", "KDAUSDT": "KDA-USDT",
                             "LUNAUSDT": "LUNA-USDT",
                             "VRAUSDT": "VRA-USDT", "ADAUSDT": "ADA-USDT", "BLOKUSDT": "BLOK-USDT",
                             "SOLUSDT": "SOL-USDT",
                             "SHIBUSDT": "SHIB-USDT", "FTMUSDT": "FTM-USDT", "AVAXUSDT": "AVAX-USDT",
                             "HTRUSDT": "HTR-USDT",
                             "STRONGUSDT": "STRONG-USDT", "QRDOUSDT": "QRDO-USDT", "MATICUSDT": "MATIC-USDT",
                             "ATOMUSDT": "ATOM-USDT",
                             "GALAUSDT": "GALA-USDT", "HEROUSDT": "HERO-USDT", "NEARUSDT": "NEAR-USDT",
                             "KCSUSDT": "KCS-USDT",
                             "LINKUSDT": "LINK-USDT", "BNBUSDT": "BNB-USDT",
                             "CROUSDT": "CRO-USDT", "DOTUSDT": "DOT-USDT", "BOSONUSDT": "BOSON-USDT",
                             "SANDUSDT": "SAND-USDT",
                             "WAVESUSDT": "WAVES-USDT", "ROSEUSDT": "ROSE-USDT", "RNDRUSDT": "RNDR-USDT",
                             "SDAOUSDT": "SDAO-USDT",
                             "ZECUSDT": "ZEC-USDT", "ETCUSDT": "ETC-USDT", "ANCUSDT": "ANC-USDT",
                             "RUNEUSDT": "RUNE-USDT", "APEUSDT": "APE-USDT",
                             "MOVRUSDT": "MOVR-USDT",
                             "XRPUSDT": "XRP-USDT", "TELUSDT": "TEL-USDT", "JASMYUSDT": "JASMY-USDT",
                             "DOGEUSDT": "DOGE-USDT",
                             "PYRUSDT": "PYR-USDT", "MANAUSDT": "MANA-USDT", "ONEUSDT": "ONE-USDT",
                             "ALGOUSDT": "ALGO-USDT",
                             "ELONUSDT": "ELON-USDT", "FLUXUSDT": "FLUX-USDT", "IMXUSDT": "IMX-USDT",
                             "VETUSDT": "VET-USDT",
                             "RMRKUSDT": "RMRK-USDT", "QNTUSDT": "QNT-USDT"}

    list_crypto_of_kucoin_future = {"BTCUSDT": "XBTUSDTM", "ETHUSDT": "ETHUSDTM", "APEUSDT": "APEUSDTM",
                                    "SLPUSDT": "SLPUSDTM",
                                    "GALAUSDT": "GALAUSDTM", "ADAUSDT": "ADAUSDTM", "LRCUSDT": "LRCUSDTM",
                                    "SOLUSDT": "SOLUSDTM",
                                    "SHIBUSDT": "SHIBUSDTM", "FTMUSDT": "FTMUSDTM", "AVAXUSDT": "AVAXUSDTM",
                                    "ICPUSDT": "ICPUSDTM",
                                    "TLMUSDT": "TLMUSDTM", "CHZUSDT": "CHZUSDTM", "MATICUSDT": "MATICUSDTM",
                                    "ATOMUSDT": "ATOMUSDTM",
                                    "GRTUSDT": "GRTUSDTM", "XEMUSDT": "XEMUSDTM", "NEARUSDT": "NEARUSDTM",
                                    "LINAUSDT": "LINAUSDTM",
                                    "LINKUSDT": "LINKUSDTM", "BNBUSDT": "BNBUSDTM",
                                    "ALGOUSDT": "ALGOUSDTM", "DOTUSDT": "DOTUSDTM", "DYDXUSDT": "DYDXUSDTM",
                                    "SANDUSDT": "SANDUSDTM",
                                    "WAVESUSDT": "WAVESUSDTM", "DGBUSDT": "DGBUSDTM", "RNDRUSDT": "RNDRUSDTM",
                                    "ENJUSDT": "ENJUSDTM",
                                    "ZECUSDT": "ZECUSDTM", "ETCUSDT": "ETCUSDTM", "RVNUSDT": "RVNUSDTM",
                                    "FLOWUSDT": "FLOWUSDTM", "DASHUSDT": "DASHUSDTM", "CRVUSDT": "CRVUSDTM",
                                    "XRPUSDT": "XRPUSDTM", "TELUSDT": "TELUSDTM", "1INCHUSDT": "1INCHUSDTM",
                                    "DOGEUSDT": "DOGEUSDTM",
                                    "BATUSDT": "BATUSDTM", "SUSHIUSDT": "SUSHIUSDTM", "ONEUSDT": "ONEUSDTM",
                                    "OCEANUSDT": "OCEANUSDTM",
                                    "THETAUSDT": "THETAUSDTM", "FILUSDT": "FILUSDTM", "IMXUSDT": "IMXUSDTM",
                                    "VETUSDT": "VETUSDTM", "TRXUSDT": "TRXUSDTM", "MANAUSDT": "MANAUSDTM",
                                    "AXSUSDT": "AXSUSDTM"}

    def copy_trade(data):
        # fill url_client with URL server your client example like this 'http://example.com', ...
        url_client = []
        if copy_traiding == True:
            if url_client != []:
                data_sending = data
                url_sending = url_client
                for i in url_client:
                    return requests.post(i, data_sending)
            else:
                pass
        else:
            pass


    def balance_kucoin(a):
        c = a.index("-")
        b = a[:c]
        mojodi = clientts.get_account_list(b)
        for lsit in mojodi:
            return lsit.get("balance")


    def change_vol(vol_to_dollar):
        if vol_to_dollar >= 1:
            return int(round(vol_to_dollar,0))
        else:
            x = str(vol_to_dollar)
            for i in x:
                if i != '0' and i != '.':
                    c = i
                    break
            l = x.find(c)
            z = l -1
            return round(vol_to_dollar, z)

    if data['passphrase'] != config.PASSPHRASE_Spot:
        if data['passphrase'] != config.PASSPHRASE_future:
            if data['passphrase'] != config.PASSPHRASE_Spot_grid:
                return {
                    "error": "sorry you can't send anything"
                }
    if data['passphrase'] == config.PASSPHRASE_Spot_grid:
        if data['strategy']['order_action'] == "buy":
            try:
                crypto_buy_grid = data['ticker']
                buy_spot_grid = data['strategy']['order_action']
                net_price_grid_buy = data['strategy']['order_price']
                lot_buy_gridd = data['strategy']['order_contracts']
                time_frame_grid_buy = data['strategy']['TimeFrame']

                for z, y in list_crypto_of_kucoin.items():
                    if z == crypto_buy_grid:
                        crypto_buy_grid_new = y
                        break

                lot_to_dolarr = lot_buy_gridd / net_price_grid_buy
                net_dollar_gridd = change_vol(lot_to_dolarr)

                buy_Spot = client.create_market_order(crypto_buy_grid_new, buy_spot_grid, size=net_dollar_gridd)
                print(buy_Spot)


                buy_in_db_grid = KSpots(position_lot=net_dollar_gridd, name_curency=crypto_buy_grid,
                                        timeframe=time_frame_grid_buy, net_price=net_price_grid_buy,
                                        net_dollar=lot_buy_gridd)
                db.session.add(buy_in_db_grid)
                db.session.commit()

                copy_trade(data=data)

                text = "kharid {},dar kucoin tedad {}, dar price {} spot-grid".format(crypto_buy_grid, net_dollar_gridd, net_price_grid_buy)
                if chat_id != 0:
                    tb.send_message(chat_id, text)
                    return data
                else:
                    return data
            except:
                return {
                    "error": "something its wrong in spot_buy_grid"
                }

        if data['strategy']['order_action'] == "sell":
            try:
                crypto_sell_grid = data['ticker']
                sell_spot = data['strategy']['order_action']
                net_price_grid_sell = data['strategy']['order_price']
                time_frame_grid_sell = data['strategy']['TimeFrame']

                for q, w in list_crypto_of_kucoin.items():
                    if q == crypto_sell_grid:
                        crypto_buy_grid_news = w
                        break

                quary_time_grid = db.session.query(KSpots).filter(KSpots.name_curency == crypto_sell_grid,
                                                                  KSpots.timeframe == time_frame_grid_sell,
                                                                  KSpots.net_price < net_price_grid_sell).all()
                if quary_time_grid != []:
                    if dca_traiding == True:
                        allins = []
                        for g in quary_time_grid:
                            all_ins = float(g.net_dollar)
                            allins.append(all_ins)
                        all_lots = sum(allins)
                        # all_lotss = all_lots - ((all_lots * 0.1) / 100)
                        dollar_lots = all_lots / net_price_grid_sell

                        sell_Spot = client.create_market_order(crypto_buy_grid_news, sell_spot, size=dollar_lots)
                        print(sell_Spot)

                        for n in quary_time_grid:
                            db.session.delete(n)
                            db.session.commit()

                        copy_trade(data=data)

                        text = "forosh {},dar kucoin tedad {}, dar price {} spot-grid-dca".format(crypto_sell_grid, dollar_lots,
                                                                                net_price_grid_sell)
                        if chat_id != 0:
                            tb.send_message(chat_id, text)
                            return data
                        else:
                            return data

                    else:
                        allin = []
                        for j in quary_time_grid:
                            all_in = float(j.position_lot)
                            allin.append(all_in)
                        all_lot = sum(allin)

                        try:
                            sell_Spot = client.create_market_order(crypto_buy_grid_news, sell_spot, size=all_lot)
                            print(sell_Spot)

                            for d in quary_time_grid:
                                db.session.delete(d)
                                db.session.commit()

                            copy_trade(data=data)

                            text = "forosh dar kucoin {}, tedad {}, dar price {} spot-grid".format(crypto_sell_grid, all_lot,
                                                                                    net_price_grid_sell)
                            if chat_id != 0:
                                tb.send_message(chat_id, text)
                                return data
                            else:
                                return data
                        except:
                            total_bln = balance_kucoin(crypto_buy_grid_news)
                            if float(total_bln) < all_lots:
                                sell_Spot = client.create_market_order(crypto_buy_grid_news, sell_spot, size=total_bln)
                                print(sell_Spot)

                            for d in quary_time_grid:
                                db.session.delete(d)
                                db.session.commit()

                            copy_trade(data=data)

                            text = "forosh dar kucoin {}, tedad {}, dar price {} spot-grid".format(crypto_sell_grid, total_bln,
                                                                                    net_price_grid_sell)
                            if chat_id != 0:
                                tb.send_message(chat_id, text)
                                return data
                            else:
                                return data
                else:
                    pass
            except:
                return {
                    "error": "something its wrong in spot_sell_grid"
                }

    if data['passphrase'] == config.PASSPHRASE_Spot:
        if data['strategy']['order_action'] == "buy":
            try:
                crypto_buy = data['ticker']
                buy_spot = data['strategy']['order_action']
                lot_buyy = data['strategy']['order_contracts']
                time_frame_spot = data['strategy']['TimeFrame']
                net_price_spot = data['strategy']['order_price']

                for e, r in list_crypto_of_kucoin.items():
                    if e == crypto_buy:
                        crypto_buy_grid_newk = r
                        break

                lot_to_dolarrr = lot_buyy / net_price_spot
                net_dollar_spott = change_vol(lot_to_dolarrr)


                quary_empty = db.session.query(KDca).filter(KDca.name_curency == crypto_buy,
                                                                 KDca.timeframe == time_frame_spot).all()
                for s in quary_empty:
                    db.session.delete(s)
                    db.session.commit()

                buy_Spot = client.create_market_order(crypto_buy_grid_newk, buy_spot, size=net_dollar_spott)
                print(buy_Spot)

                buy_in_db_spot = KDca(position_lot=net_dollar_spott, name_curency=crypto_buy, timeframe=time_frame_spot,
                                      net_price=net_price_spot, net_dollar=lot_buyy)
                db.session.add(buy_in_db_spot)
                db.session.commit()

                copy_trade(data=data)

                text = "kharid dar kucoin {}, tedad {},dar price {} spot".format(crypto_buy, net_dollar_spott, net_price_spot)
                if chat_id != 0:
                    tb.send_message(chat_id, text)
                    return data
                else:
                    return data
            except:
                return {
                    "error": "something its wrong in spot_buy"
                }


        if data['strategy']['order_action'] == "sell":
            try:
                crypto_sell = data['ticker']
                sell_spot = data['strategy']['order_action']
                lot_sells = data['strategy']['order_contracts']
                time_frame_spot_sell = data['strategy']['TimeFrame']
                net_price_sell = data['strategy']['order_price']

                for t, y in list_crypto_of_kucoin.items():
                    if t == crypto_sell:
                        crypto_buy_grid_newks = y
                        break

                quary_time_spott = db.session.query(KDca).filter(KDca.name_curency == crypto_sell,
                                                                 KDca.timeframe == time_frame_spot_sell).all()

                if dca_traiding == True:
                    quary_time_spot = db.session.query(KDca).filter(KDca.name_curency == crypto_sell,
                                                                    KDca.timeframe == time_frame_spot_sell,
                                                                    KDca.net_price < net_price_sell).all()
                    if quary_time_spot == []:
                        dollar_valuee = quary_time_spott[0].position_lot
                        dollar_value_totall = float(dollar_valuee)
                        try:
                            sell_Spot = client.create_market_order(crypto_buy_grid_newks, sell_spot, size=dollar_value_totall)
                            print(sell_Spot)

                            for p in quary_time_spot:
                                db.session.delete(p)
                                db.session.commit()

                            copy_trade(data=data)

                            text = "forosh dar kucoin {}, tedad {},dar price {} spot_dca".format(crypto_sell, dollar_value_totall, net_price_sell)
                            if chat_id != 0:
                                tb.send_message(chat_id, text)
                                return data
                            else:
                                return data
                        except:
                            total_bln = balance_kucoin(crypto_buy_grid_newks)
                            if float(total_bln) < dollar_value_totall:
                                sell_Spot = client.create_market_order(crypto_buy_grid_newks, sell_spot, size=total_bln)
                                print(sell_Spot)

                            for p in quary_time_spot:
                                db.session.delete(p)
                                db.session.commit()

                            copy_trade(data=data)

                            text = "forosh dar kucoin {}, tedad {},dar price {} spot_dca".format(crypto_sell, total_bln, net_price_sell)
                            if chat_id != 0:
                                tb.send_message(chat_id, text)
                                return data
                            else:
                                return data
                    else:
                        lot_Dca = lot_sells / net_price_sell
                        lot_Dcaa = change_vol(lot_Dca)
                        sell_Spot = client.create_market_order(crypto_buy_grid_newks, sell_spot, size=lot_Dcaa)
                        print(sell_Spot)
                        for s in quary_time_spot:
                            db.session.delete(s)
                            db.session.commit()

                        copy_trade(data=data)

                        text = "forosh dar kucoin {}, tedad {},dar price {} spot".format(crypto_sell, lot_Dcaa, net_price_sell)
                        if chat_id != 0:
                            tb.send_message(chat_id, text)
                            return data
                        else:
                            return data


                else:
                    dollar_valuee = quary_time_spott[0].position_lot
                    dollar_value_totall = float(dollar_valuee)
                    try:
                        sell_Spot = client.create_market_order(crypto_buy_grid_newks, sell_spot, size=dollar_value_totall)
                        print(sell_Spot)

                        for p in quary_time_spott:
                            db.session.delete(p)
                            db.session.commit()

                        copy_trade(data=data)

                        text = "forosh dar kucoin {}, tedad {},dar price {} spot".format(crypto_sell, dollar_value_totall, net_price_sell)
                        if chat_id != 0:
                            tb.send_message(chat_id, text)
                            return data
                        else:
                            return data
                    except:
                        total_bln = balance_kucoin(crypto_buy_grid_newks)
                        if float(total_bln) < dollar_value_totall:
                            sell_Spot = client.create_market_order(crypto_buy_grid_newks, sell_spot, size=total_bln)
                            print(sell_Spot)

                        for p in quary_time_spott:
                            db.session.delete(p)
                            db.session.commit()

                        copy_trade(data=data)

                        text = "forosh dar kucoin {}, tedad {},dar price {} spot".format(crypto_sell, total_bln, net_price_sell)
                        if chat_id != 0:
                            tb.send_message(chat_id, text)
                            return data
                        else:
                            return data
            except:
                return {
                    "error": "something its wrong in spot_sell"
                }

    #FUTURE

    # open position buy future
    if data['passphrase'] == config.PASSPHRASE_future:
        if data['strategy']['order_action'] == "buy" and data['strategy']['position_size'] != 0:
            if data['strategy']['message'] == "future_BUY" or data['strategy']['message'] == "future_BUY_SELL":
                try:
                    crypto_buy_f = data['ticker']
                    lot_buy_f = abs(data['strategy']['position_size'])
                    levrage_position_buy = data['strategy']['leverage']
                    time_frame = data['strategy']['TimeFrame']
                    order_price_now_buy = data['strategy']['order_price']

                    for u, i in list_crypto_of_kucoin_future.items():
                        if u == crypto_buy_f:
                            crypto_buy_f_new = i
                            break


                    vol_to_dollars = (lot_buy_f / order_price_now_buy) * int(levrage_position_buy)
                    min_b = api_kucoin.min_margin(sym=crypto_buy_f_new)
                    org_lot_b = vol_to_dollars / min_b
                    volume_dollars_b = change_vol(org_lot_b)
                    # print(volume_dollars)

                    time.sleep(11)

                    try:
                        print(api_kucoin.closeOrders(sym=crypto_buy_f_new))
                    except:
                        pass

                    time.sleep(12)

                    buy_future = api_kucoin.futurekucoin(sym=crypto_buy_f_new, sid='buy', levr=levrage_position_buy,
                                                         siz=volume_dollars_b)
                    print(buy_future)

                    copy_trade(data=data)

                    text = "kucoin buy future {}, tedad {}, time {}, price {}".format(crypto_buy_f, lot_buy_f, time_frame,order_price_now_buy)
                    if chat_id != 0:
                        tb.send_message(chat_id, text)
                        return data
                    else:
                        return data
                except:
                    return {
                        "error": "something its wrong in futures_buy"
                    }

    # Close position buy future
        if data['strategy']['order_action'] == "sell" and data['strategy']['position_size'] <= 0:
            if data['strategy']['message'] == "future_BUY" or data['strategy']['message'] == "future_BUY_SELL":
                if data['strategy']['position_size'] < 0 and data['strategy']['message'] == "future_BUY_SELL":
                    pass
                else:
                    try:
                        time_frame = data['strategy']['TimeFrame']
                        crypto_close_f = data['ticker']
                        order_price_now_buy_close = data['strategy']['order_price']

                        for u, i in list_crypto_of_kucoin_future.items():
                            if u == crypto_close_f:
                                crypto_close_buy_f = i
                                break

                        print(api_kucoin.closeOrders(sym=crypto_close_buy_f))

                        copy_trade(data=data)

                        text = "kucoin close future_buy {}, time {}, price {}".format(crypto_close_f, time_frame,order_price_now_buy_close)
                        if chat_id != 0:
                            tb.send_message(chat_id, text)
                            return data
                        else:
                            return data
                    except:
                        return {
                            "error": "something its wrong in futures_buy_close"
                    }


    # open position sell future
        if data['strategy']['order_action'] == "sell" and data['strategy']['position_size'] != 0:
            if data['strategy']['message'] == "future_SELL" or data['strategy']['message'] == "future_BUY_SELL":
                try:
                    crypto_sell_f = data['ticker']
                    lot_sell_f = abs(data['strategy']['position_size'])
                    levrage_position_sell = data['strategy']['leverage']
                    time_frame = data['strategy']['TimeFrame']
                    order_price_now_sell = data['strategy']['order_price']

                    for k, l in list_crypto_of_kucoin_future.items():
                        if k == crypto_sell_f:
                            crypto_sell_f_news = l
                            break

                    vol_to_dollars = (lot_sell_f / order_price_now_sell) * int(levrage_position_sell)
                    min_s = api_kucoin.min_margin(sym=crypto_sell_f_news)
                    org_lot_s = vol_to_dollars / min_s
                    volume_dollars = change_vol(org_lot_s)
                    # print(volume_dollars)

                    time.sleep(11)

                    try:
                        print(api_kucoin.closeOrders(sym=crypto_sell_f_news))
                    except:
                        pass

                    time.sleep(12)

                    sell_future = api_kucoin.futurekucoin(sym=crypto_sell_f_news, sid='sell', levr=levrage_position_sell,
                                                          siz=volume_dollars)
                    print(sell_future)

                    copy_trade(data=data)

                    text = "kucoin sell future {}, tedad {}, time {}, price {}".format(crypto_sell_f, lot_sell_f, time_frame,order_price_now_sell)
                    if chat_id != 0:
                        tb.send_message(chat_id, text)
                        return data
                    else:
                        return data
                except:
                    return {
                        "error": "something its wrong in futures_sell"
                    }

    # Close position sell future
        if data['strategy']['order_action'] == "buy" and data['strategy']['position_size'] >= 0:
            if data['strategy']['message'] == "future_SELL" or data['strategy']['message'] == "future_BUY_SELL":
                if data['strategy']['position_size'] > 0 and data['strategy']['message'] == "future_BUY_SELL":
                    pass
                else:
                    try:
                        time_frame = data['strategy']['TimeFrame']
                        crypto_close_f = data['ticker']
                        order_price_now_sell_close = data['strategy']['order_price']

                        for k, l in list_crypto_of_kucoin_future.items():
                            if k == crypto_close_f:
                                crypto_close_sell_f = l
                                break

                        print(api_kucoin.closeOrders(sym=crypto_close_sell_f))

                        copy_trade(data=data)

                        text = "kucoin close future_sell {}, time {}, price {}".format(crypto_close_f, time_frame,order_price_now_sell_close)
                        if chat_id != 0:
                            tb.send_message(chat_id, text)
                            return data
                        else:
                            return data
                    except:
                        return {
                            "error": "something its wrong in futures_sell_close"
                    }

    # return data
