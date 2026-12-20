// context/AppContext.jsx
import { createContext, useContext, useState, useRef, useEffect, useCallback } from 'react'
import { STATUS_FLOW } from '../data/restaurants'
import { useNavigate } from "react-router-dom";
import { getOrders, createOrder, updateOrderStatus } from '../api/orders'
import { applyPromoCode, applyOffers } from '../api/promotions'
import { loginRequest, registerRequest, meRequest, logoutRequest } from '../api/auth'
import { getFavourites, addFavourite, removeFavourite } from '../api/account'
import { USE_MOCK_API } from '../api/config'

const AppCtx = createContext()

export function AppProvider({ children }) { 
  const [user, setUser]       = useState(null);
  const [authReady, setAuthReady] = useState(USE_MOCK_API);
  const [error, setError]     = useState("");
  const [promoCode, setPromoCode] = useState("");
  const [discount, setDiscount] = useState(0);
  const [offersDiscount, setOffersDiscount] = useState(0);
  const [appliedOffers, setAppliedOffers] = useState([]); 
  const [cartTotal, setCartTotal] = useState(0);
  const [role, setRole]       = useState("customer");
  const [orders, setOrders]   = useState([]);
  const [favorites, setFavorites] = useState([]);
  const [toast, setToast]     = useState(null);
  const [selectedRestaurant, setSelectedRestaurant] = useState(null);
  const [activeOrder, setActiveOrder] = useState(null);
  const [page, setPage] = useState("home");
  const toastTimer = useRef(null);
  const navigate = useNavigate();

  const loadOrders = useCallback(async () => {
    if (!user) return;
    try {
      const userOrders = await getOrders(user.email);
      setOrders(userOrders);
    } catch (error) {
      console.error('Failed to load orders:', error);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      loadOrders();
    } else {
      setOrders([]);
    }
  }, [loadOrders, user]);

  useEffect(() => {
    // Restore the real session from the httpOnly cookie, if any.
    if (!USE_MOCK_API) {
      meRequest().then((me) => {
        if (me) { setUser(me); setRole(me.role); }
      }).finally(() => setAuthReady(true));
    }
  }, []);

  useEffect(() => {
    if (!USE_MOCK_API && user) {
      getFavourites().then((favs) => { if (Array.isArray(favs)) setFavorites(favs); }).catch(() => {});
    }
  }, [user]);

  useEffect(() => {
    // Load favorites from localStorage
    const savedFavorites = localStorage.getItem('food-ordering-favorites');
    if (savedFavorites) {
      try {
        setFavorites(JSON.parse(savedFavorites));
      } catch (error) {
        console.error('Failed to load favorites:', error);
        setFavorites([]); 
      }
    }
  }, []);

  const toggleFavorite = (restaurantId) => {
    if (!USE_MOCK_API && user) {
      const isFav = favorites.includes(restaurantId);
      const request = isFav ? removeFavourite(restaurantId) : addFavourite(restaurantId);
      request.then((favs) => { if (Array.isArray(favs)) setFavorites(favs); })
        .catch(() => showToast('Could not update favourites', 'error'));
      return;
    }
    setFavorites(prev => {
      const isFavorite = prev.includes(restaurantId);
      const newFavorites = isFavorite
        ? prev.filter(id => id !== restaurantId)
        : [...prev, restaurantId];
      
      // Save to localStorage
      localStorage.setItem('food-ordering-favorites', JSON.stringify(newFavorites));
      return newFavorites;
    });
  };

  const isFavorite = (restaurantId) => {
    return favorites.includes(restaurantId);
  };

  const showToast = (msg, type = "success") => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ msg, type });
    toastTimer.current = setTimeout(() => setToast(null), 3000);
  };

  const login = async (email, password, selectedRole) => {
    const { user: loggedIn } = await loginRequest(email, password, selectedRole);
    setUser(loggedIn);
    setRole(loggedIn.role);
    showToast(`Welcome back! 👋`);
    return loggedIn;
  };

  const register = async (name, email, password, selectedRole) => {
    const { user: registered } = await registerRequest({ name, email, password, role: selectedRole });
    setUser(registered);
    setRole(registered.role);
    return registered;
  };

  const logout = async () => {
    await logoutRequest();
    setUser(null); setRole("customer"); setOrders([]); setActiveOrder(null);
    navigate("/"); showToast("Logged out successfully");
  };

  const placeOrder = async (cart, cartTotal, customerInfo = {}) => {
    if (!user) { navigate("/auth"); return; }
    if (cart.length === 0) return;
    const order = {
      id: `ORD-${Date.now().toString(36).toUpperCase()}`,
      items: [...cart],
      total: cartTotal,
      restaurantName: cart[0].restaurantName,
      restaurantId: cart[0].restaurantId,
      status: "placed",
      statusIndex: 0,
      placedAt: new Date().toLocaleTimeString(),
      customerInfo,
    };
    try {
      const { order: createdOrder, orders: updatedOrders } = await createOrder(user.email, {
        ...order,
        customerInfo: { ...customerInfo, promoCode: promoCode || undefined },
      });
      setOrders(updatedOrders);
      setActiveOrder(createdOrder);
      clearPromo();
      // Cart is cleared in Checkout component after successful order placement
      navigate(`/tracking/${createdOrder.id}`);
      showToast("Order placed! 🎉 Tracking live.");
      return createdOrder;
    } catch (error) {
      console.error('Failed to place order:', error);
      const message = error.message || 'Failed to place order. Please try again.';
      showToast(message, "error");
      throw error;
    }
  };

  const applyPromo = async (cartTotal) => {
    setError("");

    try {
      const data = await applyPromoCode(promoCode, cartTotal);
      setDiscount(data.discount);
      showToast("Promo applied 🎉");
    } catch (err) {
      setError(err.message || 'Failed to apply promo code.');
      setDiscount(0);
      throw err;
    }
  };

  const clearPromo = () => {
    setPromoCode("");
    setDiscount(0);
    setError("");
  };


  const applyAllOffers = async (cart) => {
  const data = await applyOffers(cart);

  setOffersDiscount(data.discount);
  setAppliedOffers(data.appliedOffers);
};

  const updateOrderStatusByUser = async (orderId, newStatus) => {
    if (!user) throw new Error("User not authenticated");
    
    try {
      const updated = await updateOrderStatus(orderId, newStatus);
      setOrders(prev => Array.isArray(updated)
        ? updated
        : prev.map(o => (o.id === orderId ? { ...o, ...updated } : o)));
      setActiveOrder(prev => {
        if (prev && prev.id === orderId) {
          const newIndex = STATUS_FLOW.indexOf(newStatus);
          return { ...prev, status: newStatus, statusIndex: newIndex };
        }
        return prev;
      });
      return updated;
    } catch (error) {
      console.error('Failed to update order status:', error);
      throw error;
    }
  };

  return (
    <AppCtx.Provider value={{
      user, role, authReady, orders, favorites, toast, selectedRestaurant, activeOrder, page,
      offersDiscount, appliedOffers, promoCode, setPromoCode, discount, cartTotal, setCartTotal, promoError: error,
      setSelectedRestaurant, setActiveOrder, setPage,
      login, register, logout, placeOrder, showToast, toggleFavorite, isFavorite, applyPromo, clearPromo, applyAllOffers, updateOrderStatus: updateOrderStatusByUser
    }}>
      {children}
    </AppCtx.Provider>
  ); }

export const useApp = () => useContext(AppCtx)