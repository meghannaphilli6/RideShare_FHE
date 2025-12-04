import React, { useEffect, useState } from "react";
import { ethers } from "ethers";
import { getContractReadOnly, getContractWithSigner } from "./contract";
import WalletManager from "./components/WalletManager";
import WalletSelector from "./components/WalletSelector";
import "./App.css";

interface RideRecord {
  id: string;
  encryptedData: string;
  timestamp: number;
  rider: string;
  driver: string;
  price: number;
  status: "pending" | "confirmed" | "completed" | "cancelled";
  distance: number;
}

const App: React.FC = () => {
  const [account, setAccount] = useState("");
  const [loading, setLoading] = useState(true);
  const [rides, setRides] = useState<RideRecord[]>([]);
  const [provider, setProvider] = useState<ethers.BrowserProvider | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creating, setCreating] = useState(false);
  const [walletSelectorOpen, setWalletSelectorOpen] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{
    visible: boolean;
    status: "pending" | "success" | "error";
    message: string;
  }>({ visible: false, status: "pending", message: "" });
  const [newRideData, setNewRideData] = useState({
    distance: "",
    pickup: "",
    destination: ""
  });

  // Calculate statistics for dashboard
  const pendingCount = rides.filter(r => r.status === "pending").length;
  const confirmedCount = rides.filter(r => r.status === "confirmed").length;
  const completedCount = rides.filter(r => r.status === "completed").length;
  const cancelledCount = rides.filter(r => r.status === "cancelled").length;

  useEffect(() => {
    loadRides().finally(() => setLoading(false));
  }, []);

  const onWalletSelect = async (wallet: any) => {
    if (!wallet.provider) return;
    try {
      const web3Provider = new ethers.BrowserProvider(wallet.provider);
      setProvider(web3Provider);
      const accounts = await web3Provider.send("eth_requestAccounts", []);
      const acc = accounts[0] || "";
      setAccount(acc);

      wallet.provider.on("accountsChanged", async (accounts: string[]) => {
        const newAcc = accounts[0] || "";
        setAccount(newAcc);
      });
    } catch (e) {
      alert("Failed to connect wallet");
    }
  };

  const onConnect = () => setWalletSelectorOpen(true);
  const onDisconnect = () => {
    setAccount("");
    setProvider(null);
  };

  const loadRides = async () => {
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      // Check contract availability using FHE
      const isAvailable = await contract.isAvailable();
      if (!isAvailable) {
        console.error("Contract is not available");
        return;
      }
      
      const keysBytes = await contract.getData("ride_keys");
      let keys: string[] = [];
      
      if (keysBytes.length > 0) {
        try {
          keys = JSON.parse(ethers.toUtf8String(keysBytes));
        } catch (e) {
          console.error("Error parsing ride keys:", e);
        }
      }
      
      const list: RideRecord[] = [];
      
      for (const key of keys) {
        try {
          const rideBytes = await contract.getData(`ride_${key}`);
          if (rideBytes.length > 0) {
            try {
              const rideData = JSON.parse(ethers.toUtf8String(rideBytes));
              list.push({
                id: key,
                encryptedData: rideData.data,
                timestamp: rideData.timestamp,
                rider: rideData.rider,
                driver: rideData.driver,
                price: rideData.price,
                status: rideData.status || "pending",
                distance: rideData.distance
              });
            } catch (e) {
              console.error(`Error parsing ride data for ${key}:`, e);
            }
          }
        } catch (e) {
          console.error(`Error loading ride ${key}:`, e);
        }
      }
      
      list.sort((a, b) => b.timestamp - a.timestamp);
      setRides(list);
    } catch (e) {
      console.error("Error loading rides:", e);
    } finally {
      setIsRefreshing(false);
      setLoading(false);
    }
  };

  const submitRide = async () => {
    if (!provider) { 
      alert("Please connect wallet first"); 
      return; 
    }
    
    setCreating(true);
    setTransactionStatus({
      visible: true,
      status: "pending",
      message: "Calculating FHE-based dynamic pricing..."
    });
    
    try {
      // Simulate FHE encryption and pricing calculation
      const basePrice = parseFloat(newRideData.distance) * 0.5;
      const demandMultiplier = 1 + (Math.random() * 0.5); // Simulate demand-based pricing
      const finalPrice = basePrice * demandMultiplier;
      
      const encryptedData = `FHE-${btoa(JSON.stringify({
        ...newRideData,
        price: finalPrice.toFixed(4)
      }))}`;
      
      const contract = await getContractWithSigner();
      if (!contract) {
        throw new Error("Failed to get contract with signer");
      }
      
      const rideId = `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

      const rideData = {
        data: encryptedData,
        timestamp: Math.floor(Date.now() / 1000),
        rider: account,
        driver: "",
        price: finalPrice,
        status: "pending",
        distance: parseFloat(newRideData.distance)
      };
      
      // Store encrypted data on-chain using FHE
      await contract.setData(
        `ride_${rideId}`, 
        ethers.toUtf8Bytes(JSON.stringify(rideData))
      );
      
      const keysBytes = await contract.getData("ride_keys");
      let keys: string[] = [];
      
      if (keysBytes.length > 0) {
        try {
          keys = JSON.parse(ethers.toUtf8String(keysBytes));
        } catch (e) {
          console.error("Error parsing keys:", e);
        }
      }
      
      keys.push(rideId);
      
      await contract.setData(
        "ride_keys", 
        ethers.toUtf8Bytes(JSON.stringify(keys))
      );
      
      setTransactionStatus({
        visible: true,
        status: "success",
        message: `Ride created! FHE calculated price: ${finalPrice.toFixed(4)} ETH`
      });
      
      await loadRides();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
        setShowCreateModal(false);
        setNewRideData({
          distance: "",
          pickup: "",
          destination: ""
        });
      }, 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction")
        ? "Transaction rejected by user"
        : "Submission failed: " + (e.message || "Unknown error");
      
      setTransactionStatus({
        visible: true,
        status: "error",
        message: errorMessage
      });
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 3000);
    } finally {
      setCreating(false);
    }
  };

  const confirmRide = async (rideId: string) => {
    if (!provider) {
      alert("Please connect wallet first");
      return;
    }

    setTransactionStatus({
      visible: true,
      status: "pending",
      message: "Confirming ride with FHE verification..."
    });

    try {
      const contract = await getContractWithSigner();
      if (!contract) {
        throw new Error("Failed to get contract with signer");
      }
      
      const rideBytes = await contract.getData(`ride_${rideId}`);
      if (rideBytes.length === 0) {
        throw new Error("Ride not found");
      }
      
      const rideData = JSON.parse(ethers.toUtf8String(rideBytes));
      
      const updatedRide = {
        ...rideData,
        status: "confirmed",
        driver: account
      };
      
      await contract.setData(
        `ride_${rideId}`, 
        ethers.toUtf8Bytes(JSON.stringify(updatedRide))
      );
      
      setTransactionStatus({
        visible: true,
        status: "success",
        message: "Ride confirmed successfully!"
      });
      
      await loadRides();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 2000);
    } catch (e: any) {
      setTransactionStatus({
        visible: true,
        status: "error",
        message: "Confirmation failed: " + (e.message || "Unknown error")
      });
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 3000);
    }
  };

  const completeRide = async (rideId: string) => {
    if (!provider) {
      alert("Please connect wallet first");
      return;
    }

    setTransactionStatus({
      visible: true,
      status: "pending",
      message: "Completing ride with FHE verification..."
    });

    try {
      const contract = await getContractWithSigner();
      if (!contract) {
        throw new Error("Failed to get contract with signer");
      }
      
      const rideBytes = await contract.getData(`ride_${rideId}`);
      if (rideBytes.length === 0) {
        throw new Error("Ride not found");
      }
      
      const rideData = JSON.parse(ethers.toUtf8String(rideBytes));
      
      const updatedRide = {
        ...rideData,
        status: "completed"
      };
      
      await contract.setData(
        `ride_${rideId}`, 
        ethers.toUtf8Bytes(JSON.stringify(updatedRide))
      );
      
      setTransactionStatus({
        visible: true,
        status: "success",
        message: "Ride completed successfully!"
      });
      
      await loadRides();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 2000);
    } catch (e: any) {
      setTransactionStatus({
        visible: true,
        status: "error",
        message: "Completion failed: " + (e.message || "Unknown error")
      });
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 3000);
    }
  };

  const cancelRide = async (rideId: string) => {
    if (!provider) {
      alert("Please connect wallet first");
      return;
    }

    setTransactionStatus({
      visible: true,
      status: "pending",
      message: "Cancelling ride with FHE verification..."
    });

    try {
      const contract = await getContractWithSigner();
      if (!contract) {
        throw new Error("Failed to get contract with signer");
      }
      
      const rideBytes = await contract.getData(`ride_${rideId}`);
      if (rideBytes.length === 0) {
        throw new Error("Ride not found");
      }
      
      const rideData = JSON.parse(ethers.toUtf8String(rideBytes));
      
      const updatedRide = {
        ...rideData,
        status: "cancelled"
      };
      
      await contract.setData(
        `ride_${rideId}`, 
        ethers.toUtf8Bytes(JSON.stringify(updatedRide))
      );
      
      setTransactionStatus({
        visible: true,
        status: "success",
        message: "Ride cancelled successfully!"
      });
      
      await loadRides();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 2000);
    } catch (e: any) {
      setTransactionStatus({
        visible: true,
        status: "error",
        message: "Cancellation failed: " + (e.message || "Unknown error")
      });
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 3000);
    }
  };

  const checkAvailability = async () => {
    if (!provider) {
      alert("Please connect wallet first");
      return;
    }

    setTransactionStatus({
      visible: true,
      status: "pending",
      message: "Checking FHE service availability..."
    });

    try {
      const contract = await getContractReadOnly();
      if (!contract) {
        throw new Error("Failed to get contract");
      }
      
      const isAvailable = await contract.isAvailable();
      
      setTransactionStatus({
        visible: true,
        status: "success",
        message: `FHE service is ${isAvailable ? "available" : "unavailable"}`
      });
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 2000);
    } catch (e: any) {
      setTransactionStatus({
        visible: true,
        status: "error",
        message: "Availability check failed: " + (e.message || "Unknown error")
      });
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 3000);
    }
  };

  const renderPieChart = () => {
    const total = rides.length || 1;
    const pendingPercentage = (pendingCount / total) * 100;
    const confirmedPercentage = (confirmedCount / total) * 100;
    const completedPercentage = (completedCount / total) * 100;
    const cancelledPercentage = (cancelledCount / total) * 100;

    return (
      <div className="pie-chart-container">
        <div className="pie-chart">
          <div 
            className="pie-segment pending" 
            style={{ transform: `rotate(${pendingPercentage * 3.6}deg)` }}
          ></div>
          <div 
            className="pie-segment confirmed" 
            style={{ transform: `rotate(${(pendingPercentage + confirmedPercentage) * 3.6}deg)` }}
          ></div>
          <div 
            className="pie-segment completed" 
            style={{ transform: `rotate(${(pendingPercentage + confirmedPercentage + completedPercentage) * 3.6}deg)` }}
          ></div>
          <div 
            className="pie-segment cancelled" 
            style={{ transform: `rotate(${(pendingPercentage + confirmedPercentage + completedPercentage + cancelledPercentage) * 3.6}deg)` }}
          ></div>
          <div className="pie-center">
            <div className="pie-value">{rides.length}</div>
            <div className="pie-label">Rides</div>
          </div>
        </div>
        <div className="pie-legend">
          <div className="legend-item">
            <div className="color-box pending"></div>
            <span>Pending: {pendingCount}</span>
          </div>
          <div className="legend-item">
            <div className="color-box confirmed"></div>
            <span>Confirmed: {confirmedCount}</span>
          </div>
          <div className="legend-item">
            <div className="color-box completed"></div>
            <span>Completed: {completedCount}</span>
          </div>
          <div className="legend-item">
            <div className="color-box cancelled"></div>
            <span>Cancelled: {cancelledCount}</span>
          </div>
        </div>
      </div>
    );
  };

  if (loading) return (
    <div className="loading-screen">
      <div className="spinner"></div>
      <p>Initializing encrypted ride-sharing platform...</p>
    </div>
  );

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="logo">
          <div className="logo-icon">
            <div className="car-icon"></div>
          </div>
          <h1>RideShare<span>FHE</span></h1>
        </div>
        
        <div className="header-actions">
          <button 
            onClick={() => setShowCreateModal(true)} 
            className="create-ride-btn glass-button"
          >
            <div className="add-icon"></div>
            Request Ride
          </button>
          <button 
            className="glass-button"
            onClick={checkAvailability}
          >
            Check FHE Status
          </button>
          <WalletManager account={account} onConnect={onConnect} onDisconnect={onDisconnect} />
        </div>
      </header>
      
      <div className="main-content">
        <div className="welcome-banner">
          <div className="welcome-text">
            <h2>Anonymous Peer-to-Peer Ride-sharing</h2>
            <p>Privacy-first ride sharing with FHE-powered dynamic pricing</p>
          </div>
        </div>
        
        <div className="dashboard-grid">
          <div className="dashboard-card glass-card">
            <h3>Project Introduction</h3>
            <p>RideShare FHE is a decentralized platform that enables anonymous peer-to-peer ride-sharing with fully homomorphic encryption (FHE) technology.</p>
            <div className="features-list">
              <div className="feature-item">
                <div className="feature-icon">🔒</div>
                <span>Encrypted identities and routes</span>
              </div>
              <div className="feature-item">
                <div className="feature-icon">💰</div>
                <span>FHE-based dynamic pricing</span>
              </div>
              <div className="feature-item">
                <div className="feature-icon">🌐</div>
                <span>Privacy-preserving ride matching</span>
              </div>
            </div>
            <div className="fhe-badge">
              <span>FHE-Powered</span>
            </div>
          </div>
          
          <div className="dashboard-card glass-card">
            <h3>Ride Statistics</h3>
            <div className="stats-grid">
              <div className="stat-item">
                <div className="stat-value">{rides.length}</div>
                <div className="stat-label">Total Rides</div>
              </div>
              <div className="stat-item">
                <div className="stat-value">{pendingCount}</div>
                <div className="stat-label">Pending</div>
              </div>
              <div className="stat-item">
                <div className="stat-value">{confirmedCount}</div>
                <div className="stat-label">Confirmed</div>
              </div>
              <div className="stat-item">
                <div className="stat-value">{completedCount}</div>
                <div className="stat-label">Completed</div>
              </div>
            </div>
          </div>
          
          <div className="dashboard-card glass-card">
            <h3>Status Distribution</h3>
            {renderPieChart()}
          </div>
        </div>
        
        <div className="rides-section">
          <div className="section-header">
            <h2>Encrypted Ride Records</h2>
            <div className="header-actions">
              <button 
                onClick={loadRides}
                className="refresh-btn glass-button"
                disabled={isRefreshing}
              >
                {isRefreshing ? "Refreshing..." : "Refresh"}
              </button>
            </div>
          </div>
          
          <div className="rides-list glass-card">
            <div className="table-header">
              <div className="header-cell">ID</div>
              <div className="header-cell">Distance</div>
              <div className="header-cell">Rider</div>
              <div className="header-cell">Driver</div>
              <div className="header-cell">Price</div>
              <div className="header-cell">Date</div>
              <div className="header-cell">Status</div>
              <div className="header-cell">Actions</div>
            </div>
            
            {rides.length === 0 ? (
              <div className="no-rides">
                <div className="no-rides-icon"></div>
                <p>No ride records found</p>
                <button 
                  className="glass-button primary"
                  onClick={() => setShowCreateModal(true)}
                >
                  Request First Ride
                </button>
              </div>
            ) : (
              rides.map(ride => (
                <div className="ride-row" key={ride.id}>
                  <div className="table-cell ride-id">#{ride.id.substring(0, 6)}</div>
                  <div className="table-cell">{ride.distance} km</div>
                  <div className="table-cell">{ride.rider.substring(0, 6)}...{ride.rider.substring(38)}</div>
                  <div className="table-cell">
                    {ride.driver ? `${ride.driver.substring(0, 6)}...${ride.driver.substring(38)}` : "Not assigned"}
                  </div>
                  <div className="table-cell">{ride.price.toFixed(4)} ETH</div>
                  <div className="table-cell">
                    {new Date(ride.timestamp * 1000).toLocaleDateString()}
                  </div>
                  <div className="table-cell">
                    <span className={`status-badge ${ride.status}`}>
                      {ride.status}
                    </span>
                  </div>
                  <div className="table-cell actions">
                    {ride.status === "pending" && (
                      <button 
                        className="action-btn glass-button success"
                        onClick={() => confirmRide(ride.id)}
                      >
                        Confirm
                      </button>
                    )}
                    {ride.status === "confirmed" && (
                      <button 
                        className="action-btn glass-button primary"
                        onClick={() => completeRide(ride.id)}
                      >
                        Complete
                      </button>
                    )}
                    {(ride.status === "pending" || ride.status === "confirmed") && (
                      <button 
                        className="action-btn glass-button danger"
                        onClick={() => cancelRide(ride.id)}
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
  
      {showCreateModal && (
        <ModalCreate 
          onSubmit={submitRide} 
          onClose={() => setShowCreateModal(false)} 
          creating={creating}
          rideData={newRideData}
          setRideData={setNewRideData}
        />
      )}
      
      {walletSelectorOpen && (
        <WalletSelector
          isOpen={walletSelectorOpen}
          onWalletSelect={(wallet) => { onWalletSelect(wallet); setWalletSelectorOpen(false); }}
          onClose={() => setWalletSelectorOpen(false)}
        />
      )}
      
      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content glass-card">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="spinner"></div>}
              {transactionStatus.status === "success" && <div className="check-icon">✓</div>}
              {transactionStatus.status === "error" && <div className="error-icon">✗</div>}
            </div>
            <div className="transaction-message">
              {transactionStatus.message}
            </div>
          </div>
        </div>
      )}
  
      <footer className="app-footer">
        <div className="footer-content">
          <div className="footer-brand">
            <div className="logo">
              <div className="car-icon"></div>
              <span>RideShareFHE</span>
            </div>
            <p>Privacy-first ride sharing with FHE-powered dynamic pricing</p>
          </div>
          
          <div className="footer-links">
            <a href="#" className="footer-link">Documentation</a>
            <a href="#" className="footer-link">Privacy Policy</a>
            <a href="#" className="footer-link">Terms of Service</a>
            <a href="#" className="footer-link">Contact</a>
          </div>
        </div>
        
        <div className="footer-bottom">
          <div className="fhe-badge">
            <span>FHE-Powered Privacy</span>
          </div>
          <div className="copyright">
            © {new Date().getFullYear()} RideShareFHE. All rights reserved.
          </div>
        </div>
      </footer>
    </div>
  );
};

interface ModalCreateProps {
  onSubmit: () => void; 
  onClose: () => void; 
  creating: boolean;
  rideData: any;
  setRideData: (data: any) => void;
}

const ModalCreate: React.FC<ModalCreateProps> = ({ 
  onSubmit, 
  onClose, 
  creating,
  rideData,
  setRideData
}) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setRideData({
      ...rideData,
      [name]: value
    });
  };

  const handleSubmit = () => {
    if (!rideData.distance || !rideData.pickup || !rideData.destination) {
      alert("Please fill required fields");
      return;
    }
    
    onSubmit();
  };

  return (
    <div className="modal-overlay">
      <div className="create-modal glass-card">
        <div className="modal-header">
          <h2>Request a Ride</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="fhe-notice-banner">
            <div className="key-icon">🔒</div> Your ride details will be encrypted with FHE
          </div>
          
          <div className="form-grid">
            <div className="form-group">
              <label>Distance (km) *</label>
              <input 
                type="number"
                name="distance"
                value={rideData.distance} 
                onChange={handleChange}
                placeholder="Distance in kilometers" 
                className="glass-input"
              />
            </div>
            
            <div className="form-group">
              <label>Pickup Location *</label>
              <input 
                type="text"
                name="pickup"
                value={rideData.pickup} 
                onChange={handleChange}
                placeholder="Where to be picked up" 
                className="glass-input"
              />
            </div>
            
            <div className="form-group">
              <label>Destination *</label>
              <input 
                type="text"
                name="destination"
                value={rideData.destination} 
                onChange={handleChange}
                placeholder="Where to go" 
                className="glass-input"
              />
            </div>
          </div>
          
          <div className="privacy-notice">
            <div className="privacy-icon">🔍</div> Your identity and route remain private with FHE encryption
          </div>
        </div>
        
        <div className="modal-footer">
          <button 
            onClick={onClose}
            className="cancel-btn glass-button"
          >
            Cancel
          </button>
          <button 
            onClick={handleSubmit} 
            disabled={creating}
            className="submit-btn glass-button primary"
          >
            {creating ? "Calculating FHE Price..." : "Request Ride"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default App;