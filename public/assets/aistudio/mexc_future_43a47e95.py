from typing import Optional
from mexc_main import _FuturesHTTP



class HTTP(_FuturesHTTP):
    def order(self, 
              symbol:            str, 
              price:             float, 
              vol:               float, 
              side:              int, 
              type:              int, 
              open_type:         int, 
              position_id:       Optional[int]   = None, 
              leverage:          Optional[int]   = None, 
              external_oid:      Optional[str]   = None, 
              stop_loss_price:   Optional[float] = None, 
              take_profit_price: Optional[float] = None, 
              position_mode:     Optional[int]   = None, 
              reduce_only:       Optional[bool]  = False) -> dict:
 
        return self.call("POST", "api/v1/private/order/submit",
                            params = dict(
                                    symbol = symbol,
                                    price = price,
                                    vol = vol,
                                    side = side,
                                    type = type,
                                    openType = open_type,
                                    positionId = position_id,
                                    leverage = leverage,
                                    externalOid = external_oid,
                                    stopLossPrice = stop_loss_price,
                                    takeProfitPrice = take_profit_price,
                                    positionMode = position_mode,
                                    reduceOnly = reduce_only
                            ))
                            
    def asset(self, currency: str) -> dict:
        return self.call("GET", f"api/v1/private/account/asset/{currency}")
        
    def open_positions(self, symbol: Optional[str] = None) -> dict:
        return self.call("GET", "api/v1/private/position/open_positions", 
                            params = dict(
                                    symbol = symbol
                            ))
                            
    def get_leverage(self, symbol: str) -> dict:
        return self.call("GET", f"api/v1/private/position/leverage",
                            params = dict(
                                    symbol = symbol
                            ))
                            
    def change_leverage(self, 
                        position_id:   int, 
                        leverage:      int, 
                        open_type:     Optional[int] = None, 
                        symbol:        Optional[str] = None, 
                        position_type: Optional[int] = None) -> dict:
        
        return self.call("POST", f"api/v1/private/position/change_leverage",
                            params = dict(
                                    positionId = position_id,
                                    leverage = leverage,
                                    openType = open_type,
                                    symbol = symbol,
                                    positionType = position_type
                            ))