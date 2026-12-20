from kucoin_futures.client import Trade
from kucoin_futures.client import Market
import config

class Futurekucoin:
    def futurekucoin(self,sym,sid,levr,siz):
        api_key = config.api_keyf
        api_secret = config.api_secretf
        api_passphrase = config.api_passphrasef

        client = Trade(key=api_key, secret=api_secret, passphrase=api_passphrase, is_sandbox=False, url='')
        return client.create_market_order(symbol=sym, side=sid, lever=levr, size=siz)


    def closeOrders(self,sym):
        api_key = config.api_keyf
        api_secret = config.api_secretf
        api_passphrase = config.api_passphrasef

        client = Trade(key=api_key, secret=api_secret, passphrase=api_passphrase, is_sandbox=False, url='')
        return client.create_market_order(symbol=sym, side='', lever='', closeOrder=True)


    def min_margin(self,sym):
        api_key = config.api_keyf
        api_secret = config.api_secretf
        api_passphrase = config.api_passphrasef

        client = Market(key=api_key, secret=api_secret, passphrase=api_passphrase, is_sandbox=False, url='')
        data_margin = client.get_contract_detail(symbol=sym)
        return data_margin.get("multiplier")
        



