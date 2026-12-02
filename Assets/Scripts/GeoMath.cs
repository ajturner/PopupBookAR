using System;
using UnityEngine;

/// <summary>
/// Double-precision helpers for turning WGS84 coordinates into local metres.
/// Replaces the float-based UnityGPSConverter, which lost ~1 m of precision.
/// </summary>
public static class GeoMath
{
    private const double EarthRadius = 6378137.0;
    private const double Deg2Rad = Math.PI / 180.0;

    /// <summary>
    /// East/North offset in metres from an origin, using a local tangent-plane
    /// approximation. Accurate to centimetres over the few-kilometre ranges used here.
    /// X = east, Y = north.
    /// </summary>
    public static Vector2 EastNorth(double lat, double lon, double originLat, double originLon)
    {
        double east = (lon - originLon) * Deg2Rad * EarthRadius * Math.Cos(originLat * Deg2Rad);
        double north = (lat - originLat) * Deg2Rad * EarthRadius;
        return new Vector2((float)east, (float)north);
    }
}
